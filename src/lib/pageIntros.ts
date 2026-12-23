// The intro at the top of each main page (1.3.89): what the page is for, what that job is like
// without Chunker, and what Chunker does about it. Plain data, tested in tests/pageIntros.test.ts.
// Keep it honest: every claim here must match what the page and the engine really do.

export type IntroId = 'runs' | 'newrun' | 'schedules' | 'copies' | 'benchmarks' | 'datasets' | 'jobs' | 'logs' | 'cleanup' | 'stream' | 'health' | 'settings' | 'templates' | 'archive' | 'help' | 'viz' | 'arcade' | 'benchLibrary' | 'arcadeHome' | 'compareRuns' | 'newBenchmark' | 'datasetSummary' | 'accelerate' | 'datasetSettings';

export interface PageIntro {
  /** One line: the value of the page. */
  title: string;
  /** What the page does, in a sentence or two. */
  value: string;
  /** What the same job is like without Chunker. */
  without: string;
  /** What Chunker does about it. */
  with: string;
  /** How it works, the practical detail (optional). */
  how?: string;
}

export const PAGE_INTROS: Record<IntroId, PageIntro> = {
  datasetSettings: {
    title: 'Change a dataset, or test it on the other Search version',
    value: 'Settings edits the dataset the way Cribl Search does: its location, path filters and datatypes, partitioning, storage classes and the rest. Duplicate as… makes a copy over the same data, on Search v1 or v2, to compare the two side by side.',
    without: 'Trying a dataset on the other Search version means leaving for Cribl Search, making a new dataset by hand and copying every setting across, and an edit that goes wrong has no way back but memory.',
    with: 'Every save lists what changes first and is refused if someone changed the dataset in Cribl meanwhile. The settings it replaced are kept, so Put back restores them in one step. On Search v1, CloudTrail and Event Hubs datasets get the app\'s large-record rulesets, which allow 134,217,728 bytes per record.',
    how: 'The app keeps the 10 newest earlier settings of each dataset for 90 days. A copy reads the same bucket: no data is copied, and nothing is read until it is searched.',
  },
  datasetSummary: {
    title: 'What your datasets hold, side by side',
    value: 'Summary shows, for each selected dataset, its first and last event, events, objects, size as stored, size per object and per day, the newest file written, how long it is kept and where it lives, with totals and a CSV.',
    without: 'Finding out how much a set of buckets and Lake datasets hold, and from when to when, means a search per dataset over all time, which reads every event, or opening each bucket in its cloud console.',
    with: 'Select datasets on Datasets and choose Summarize. One file listing (no events read) answers for Lake and buckets, Lakehouse reports its own figures, and Count events, only when you ask, counts the rest exactly.',
  },
  accelerate: {
    title: 'Which fields to accelerate, best first',
    value: 'Fields to accelerate scans Lakehouse datasets and Dataset views over them, and ranks every field from the best candidate to the worst: how often searches filter or group on it, how many events have it, whether its values tell events apart and how long they are.',
    without: 'Picking accelerated fields means guessing from memory which fields people filter on, then checking each one by hand for how many events have it and how many values it takes.',
    with: 'Pick the datasets and views and read the ranking, with the reasons for every field and the ones Cribl would refuse. Measure exactly checks the top fields over the last day. Accelerate these… changes the fields on the dataset after one confirmation that lists exactly what changes.',
  },
  compareRuns: {
    title: 'See what changed between runs, and what it did',
    value: 'Compare runs puts two to four runs side by side: how they ended, how fast they went, and every setting that differs.',
    without: 'Working out why one copy took two hours and the last one six means opening each run, writing down its chunk size, parallel searches and results, and hoping nothing was missed.',
    with: 'Pick the runs on Runs and choose Compare. The fastest value in each speed row is marked, and Only settings that differ hides what they share. Nothing here changes a run.',
  },
  runs: {
    title: 'Every long job in one place, with proof of what arrived',
    value: 'Runs lists every job Chunker carries out: a long search, a replay into Stream, a migration, an export, a copy. It shows what each is doing now and what needs you.',
    without: 'A search over months of data, a replay or a migration usually becomes a pile of browser tabs and hand-made time windows. A search that dies at 2 a.m. fails quietly, and the next morning nobody can say which hours made it and which did not.',
    with: 'Each run here shows its chunks, its progress and its checks, and keeps going on Cribl when you close the browser. It tells you plainly when it needs you, for example to commit and deploy in Stream, deliver a checked cache or retry what failed. Validation then shows, chunk by chunk, that every event arrived.',
  },
  newrun: {
    title: 'Plan a long job once, and let Cribl carry it out',
    value: 'New run turns a long time range into many smaller searches that each fit Cribl\'s limits, or, for bulk moves of stored data, into Stream Replay runs of a Collector in Stream with no search. It sends what they find where you choose: Search history, Stream, Lake, Lakehouse or a checked cache delivered once.',
    without: 'One search over months of data runs into result limits, timeouts and the search queue. So people split the range by hand, guess at a chunk size and paste the query into window after window, hoping none overlap or leave a gap. Then they still have to prove nothing was lost.',
    with: 'New run measures the data and recommends a chunk size and how many searches to run at once. It checks the query, and shows what will happen and roughly what it costs before anything starts. Windows are planned back to back, so nothing is missed or counted twice, and the checks you pick prove it afterwards.',
  },
  schedules: {
    title: 'Jobs that start themselves, with no gaps between them',
    value: 'A schedule starts a run on Cribl at a set time, once or on repeat. Every run is an ordinary run you can watch, pause or stop.',
    without: 'Keeping a destination fed usually means someone remembering to run the same search every morning, working out yesterday\'s exact range by hand, and noticing when a run was missed or overlapped the one before.',
    with: 'Each repeat covers exactly the period that just ended, back to back with the last, after a wait for late data. Starts that Cribl missed are caught up one a minute. With Continue from the last good chunk, the next run also picks up whatever a failed run left behind.',
    how: 'Cribl checks for due schedules every minute, so the browser can be closed. To create one, set up the run in New run and choose Schedule….',
  },
  copies: {
    title: 'Keep a dataset copied as new data arrives, without babysitting it',
    value: 'Continuous Copy keeps a Lake or Lakehouse dataset filled from another source, one window at a time (an hour by default), for as long as you let it run.',
    without: 'Keeping a copy current usually means a scheduled search that copies "the last hour", and hoping it ran. When one fails, or Cribl was busy, that hour is quietly missing. Finding which hours are missing takes a count over the whole dataset, and events that arrived late, after the search ran, are never copied at all.',
    with: 'Chunker copies a window only once it ended 10 minutes ago, so late events are in. Its copied-up-to mark moves only past windows copied in full, so a failed window is copied again by the next run, never skipped. After a pause or an outage it catches up a few windows per run, and Cribl\'s System Messages say when a copy falls behind. Each copy below shows how far it has copied, what is waiting and every window it copied, with Pause, Resume and Skip a window.',
    how: 'Each check starts one small run, one search per window. A copy keeps its newest 48 runs and deletes older finished ones; it never deletes the copied data. To start one, pick the goal Keep a copy in New run.',
  },
  benchmarks: {
    title: 'Show how much faster the same searches are on one dataset than another',
    value: 'A benchmark times the same plain searches on several datasets over the same window: an S3 or other federated source, Lake and Lakehouse datasets you already have, the datasets your runs read and wrote, or copies it makes for you.',
    without: 'Comparing storage by hand means running a few searches when it suits you and reading timings off the screen. Windows differ, a busy minute skews one side, compute spinning up gets counted as search time, and the numbers rarely make it into something a customer or a manager can read.',
    with: 'Chunker counts each dataset first, runs one search at a time over identical windows, starts a search again when compute had to spin up so spin-up is never timed, checks the answers agree, and writes the report at three levels with a comparison table and charts. Cells that weren\'t run can be run later, failed searches run again, and your own searches come from the Search library.',
    how: 'Open Sample report to see one (S3 federated search against Lakehouse, illustrative numbers). Copies, when you ask for them, are normal runs you can follow on Runs, into new datasets kept 7 days. Export the report as PDF, HTML, CSV, Markdown or JSON, and run the searches again to add rounds.',
  },
  newBenchmark: {
    title: 'Set up a fair comparison in four steps',
    value: 'New benchmark picks the datasets and the window to compare, the searches to time, and, if you want them, new Lake or Lakehouse copies of the baseline. Review and start lists every write before anything happens.',
    without: 'A fair comparison by hand means matching windows on every dataset, picking fields that make the searches meaningful, copying the data and checking the copies hold the same events before timing anything.',
    with: 'Chunker samples the baseline, suggests the fields each search needs, checks for arrays of records it can split, and starts the searches only once every copy holds what the source holds.',
  },
  benchLibrary: {
    title: 'Keep the searches your team cares about, and time them anywhere',
    value: 'The Search library holds your own performance searches, and edited copies of the built-in ones. New benchmark offers every one beside the built-in searches.',
    without: 'Without a library, a custom search is retyped for every comparison, slightly differently each time, so two reports never quite measure the same thing.',
    with: 'Each search is KQL with {{dataset}} where the dataset goes and tokens for the fields a benchmark picks, so the same search runs on every dataset over the same window. A benchmark keeps its own copy of each search it ran, so editing the library never changes an old report.',
    how: 'New search, or Edit a copy beside any built-in search in New benchmark. Searches only read: export and send are refused. Delete asks first.',
  },
  datasets: {
    title: 'Know a dataset before you move it',
    value: 'Datasets lists every Search dataset and dataset view, with its kind, its partitions and where it lives.',
    without: 'Before a migration or a replay you often don\'t know how big a dataset is, how it is partitioned, which fields it really has or where its data starts. Finding out means trial searches that read far more than you need.',
    with: 'Open a dataset to see its fields, profile and summarize it, or turn on Dataset Intelligence. From there you can migrate a Lake or S3 dataset into Lakehouse, or re-partition a day-partitioned source by hour. The first event is found from Lake and Lakehouse metadata, without reading the data.',
    how: 'Dataset views (a query over other datasets) are listed too: open one, search it or start a run on it. Lakehouse and Cribl Lake datasets you created can be deleted; the app asks you to type the name first.',
  },
  jobs: {
    title: 'Every search the app started, and what became of it',
    value: 'Jobs lists the Cribl Search jobs Chunker started, which run each belongs to and who started that run, or the whole Search history.',
    without: 'Searches started by an app are hard to follow in Cribl\'s history. They belong to the app, not to you, and show up as "unknown". When something looks wrong, tracing which search wrote what, or stopping one that won\'t stop, is guesswork.',
    with: 'Open any job for its results, rerun it read-only, export results as CSV or NDJSON, or send them on to a destination. Stop uses the app\'s own engine when Cribl refuses your cancel, so a stuck search does stop.',
    how: 'These searches run as background jobs in Cribl Search, so they keep running if you leave the page or close the app. Search a job\'s results with $vt_results.',
  },
  logs: {
    title: 'One timeline of what happened, and why',
    value: 'Logs gathers the app\'s searches, errors, alerts and engine activity, together with each run\'s own log, in one list.',
    without: 'When a run misbehaves, the evidence is spread over Cribl\'s search log, the app backend log, the notification log and the run\'s own activity, each with its own query and its own clock.',
    with: 'Here they are merged and filterable by run, area and level. You can see what a run searched, when an alert went out and what the engine was doing, side by side. Cribl adds its lines about a minute after they happen.',
  },
  stream: {
    title: 'See and tidy what Chunker set up in Stream',
    value: 'The Stream map shows where Chunker\'s Collectors, Event Breaker rulesets, Routes and Destinations sit in each Worker Group, among everyone else\'s, with an inventory you can filter and export.',
    without: 'Objects a run made stay in Stream after it ends. Finding them means opening every Worker Group, and removing one by hand means a commit and deploy that can take other people\'s pending changes along.',
    with: 'Each object shows what uses it and when it was last used. Removing one commits only the file it lives in and deploys that commit; when someone else\'s change is in the way, it waits and writes nothing. Cleanup rules in Settings can do it for you once someone approves it, and a removed Collector, ruleset or Destination can be put back for 7 days; a removed Route is added again by the next run that needs it.',
  },
  cleanup: {
    title: 'Leave the workspace as you found it',
    value: 'Cleanup lists what Chunker created outside Stream: Lake datasets, temporary cache datasets, alert searches and Sources it turned on. Its Stream objects are on the Stream map.',
    without: 'Long jobs leave things behind, and finding them later means knowing exactly what to look for. Deleting the wrong Route or dataset can break someone else\'s pipeline.',
    with: 'Each item shows the run it belongs to and whether anything still uses it. Chunker removes only its own objects (named chunker_), refuses anything still in use, and asks you to confirm before anything is deleted.',
  },
  health: {
    title: 'Know the engine is doing its job',
    value: 'Health shows the server-side engine that carries out runs on Cribl: when it last did work, the calls it made and the errors it got.',
    without: 'A server-side job that has stopped looks just like one that is slow. Without a view of the engine, you find out hours later, from a destination that is missing data.',
    with: 'Errors are grouped by area, with what each one means and whether it is expected. Every run that is waiting says why, so you can tell "busy" from "stuck" at a glance.',
  },
  settings: {
    title: 'Defaults that fit your workspace\'s limits',
    value: 'Settings holds the defaults New run starts from and the limits every run is checked against.',
    without: 'Every workspace has its own limits: how many searches a user may run at once, how many results a search keeps, how many jobs Search history holds. Getting one wrong means runs that queue for hours, or lose rows without saying so.',
    with: 'Many limits are read from Cribl itself, so runs stay inside what your workspace allows, and New run warns before a run would cross one. Search sharing makes big runs give way when colleagues, dashboards or scheduled searches need room, and take it back when they are done. Each panel can be reset to the app\'s defaults, or everything at once.',
  },
  archive: {
    title: 'Redo any test, even after its run was deleted',
    value: 'Every run deleted in the app leaves a copy here: its settings, time range, chunks, counts, errors, Stream setup and activity.',
    without: 'Once a test run is deleted, its exact settings and outcome are gone. Redoing it means rebuilding it from memory, and comparing the new result with the old one is guesswork.',
    with: 'Run it again over the same range or a new one, put it back on the Runs page, download its report, or save it as a template. Export the archive as a file to keep a backup outside Cribl or move tests to another organization.',
    how: 'The copies are kept in the app\'s KV store: by default the newest 500 for 90 days (Settings > Run archive). No events are kept, and runs hold no sign-ins. Runs a schedule or a continuous copy removes are not archived.',
  },
  templates: {
    title: 'Do a careful job the same way every time',
    value: 'A template keeps every setting of a run you got right: the query, the chunk size, the destination, the checks and the alerts.',
    without: 'Rebuilding a careful run by hand invites small differences: a different chunk size, a missing check, an alert that no longer goes anywhere. They are hard to spot until something goes wrong.',
    with: 'Start from a template in New run, over the same length of time ending now. Templates are shared with everyone using the app in this organization, and can be exported to another one as JSON.',
    how: 'Templates are kept in the app\'s KV store. When you import them elsewhere, the destinations and Worker Groups they use must exist there too.',
  },
  help: {
    title: 'The whole manual, inside the app',
    value: 'Everything Chunker does, page by page, with how each delivery works, what each check proves and what to do when something goes wrong.',
    without: 'Long jobs in Cribl involve limits and behaviour that are documented in many places, or not at all. Most people learn them from a failed run.',
    with: 'Here they are in one place, written for this app. Ask Chunker in the menu can also answer questions about your own runs and settings.',
  },
  viz: {
    title: 'See a run the way that suits you, on every panel',
    value: 'Visualizations sets how each panel draws a run: the step boxes, a metro map, a particle Sankey, a chunk calendar, a conveyor or the 3D river, and shows every style on the same example run.',
    without: 'A long run is thousands of searches. A list of chunks or a progress bar says how far it got, but not where the time went, which part of the range is still missing, how many searches run at once or where the events ended up.',
    with: 'Chunker draws the same run in several ways from the run itself: trains on tracks for the parallel searches, bands as wide as the events that reached each destination, the whole time range as a calendar of chunks, or chunks riding a belt into their destinations. Each panel has its own Style menu and remembers your choice.',
    how: 'Your choices are saved for you only, in the app\'s store, never in the browser. Hover anything for its numbers. With reduced motion turned on in your system, nothing moves.',
  },
  arcade: {
    title: 'Play while a long run works, and still see everything it does',
    value: 'Run Arcade turns a real run into games: Chunkalicious, Chunk Breaker, Chunkman, Chunkeroids, Chunkaga and a Replay challenge. The run\'s status and its own Pause, Resume, Stop and Re-run failed stay on top.',
    without: 'A long run is mostly waiting: three minutes of Stream set-up, Lake settling, chunks that take a while. People switch away, then miss the moment a chunk fails or Stream backs up.',
    with: 'Every game is fed by the run itself. In Chunkalicious the Goat tosses the run\'s own chunks to Chunk, and a chunk that has just finished comes golden; in Chunk Breaker the wall is the run\'s chunks, finished ones gold and failed ones armoured; in Chunkman a finished chunk drops a golden chunk into the maze; in Chunkeroids and Chunkaga the rocks and flyers are the run\'s chunks, with their ids. A slowdown in the run brings a storm, and the Replay challenge asks about what the run did. The games only watch; nothing you do in them changes the run.',
    how: 'Open it with Play on a run, or from Arcade in the menu. Feed the games with switches between This run and Simulated data: a pretend run shaped like this one (its range, chunk size and parallel searches) with made-up events, for when the real run is quiet or done. Pop out puts the whole arcade in its own window, which keeps going while the app\'s tab is hidden. Each game keeps a top-10 high-score table shared by everyone who uses Chunker.',
  },
  arcadeHome: {
    title: 'Play every game, with or without a run',
    value: 'All of the Run Arcade in one place: Chunkalicious, Chunk Breaker, Chunkman, Chunkeroids, Chunkaga and the Replay challenge, on a pretend run or on one of your real runs.',
    without: 'The games only came alive while a real run was going, so there was nothing to play, or to show someone, between runs.',
    with: 'A pretend run plays by itself with made-up data: chunks start, finish, fail and retry, heavy ones are halved, Cribl throttles for a while, and the end waits for Lake to settle, the same moments a real run has. Nothing runs in Cribl. One of your runs lists your runs, running ones first, and opens that run\'s own arcade.',
    how: 'Pause, Resume, Stop, Re-run failed and New pretend run act on the pretend run only; 1×, 2× and 4× set its speed. It waits where it was while you look at other pages and carries on when you come back (for this visit); Pop out puts it in its own window.',
  },
};
