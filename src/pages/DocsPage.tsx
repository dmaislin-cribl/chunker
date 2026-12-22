import { Breadcrumb, Breadcrumbs, Button, PageHeader, Prose, TableOfContents, Toast } from '@capra/core';
import { Lightbulb } from '@capra/icons';
import PageIntro from '../components/PageIntro';
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { ChunkLegend, useTour } from '../components/Tour';
import { CACHE_DATASET_PREFIX, ENGINE_SIZES } from '../../shared/types';
import SKILL from '../../skills/chunker/SKILL.md?raw';
import FlowDemo from '../components/flow/FlowDemo';
import ChunkMascot, { PageCrumbs } from '../components/ChunkMascot';
import DeliveryExplainer from '../components/DeliveryExplainer';
import { CoordinatorDiagram, RecoveryDiagram, StreamReplayDiagram, TuningDiagram } from '../components/flow/ConceptDiagrams';
import { SECTIONS } from '../../shared/sectionModes';
import { writeClipboard } from '../lib/clipboard';
import { saveFile } from '../lib/download';

async function copySkill() {
  try {
    await writeClipboard(SKILL);
    Toast.success('Skill copied. Save it as SKILL.md in a chunker folder in your AI client\'s skills directory.');
  } catch {
    Toast.error('Could not copy (the browser blocked the clipboard). Use Download SKILL.md instead.');
  }
}

function downloadSkill() {
  saveFile('SKILL.md', SKILL, 'text/markdown');
}

/** Help: everything the app can do, page by page, with settings, permissions and common questions. */
export default function DocsPage() {
  const { open } = useTour();
  const article = useRef<HTMLElement>(null);
  // Contents links change the hash through the app's router, which doesn't scroll; do it here.
  const { hash } = useLocation();
  useEffect(() => {
    if (!hash) return;
    const el = document.getElementById(decodeURIComponent(hash.slice(1)));
    el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [hash]);
  return (
    <>
      <PageHeader
        breadcrumbs={<PageCrumbs><Breadcrumbs><Breadcrumb>Help</Breadcrumb></Breadcrumbs></PageCrumbs>}
        actions={<Button size="sm" variant="secondary" leadingIcon={Lightbulb} onClick={open}>Take the tour</Button>}
      />
      <div className="content">
        <PageIntro id="help" />
      <div className="span-9 doc">
      <Prose as="article" ref={article}>
        <div className="chunk-heading">
          <ChunkMascot pose="hello" size={64} />
          <h1>Chunker help</h1>
        </div>
        <p>
          Chunker runs one KQL query over a long time range as many smaller searches, called chunks, so each search stays
          under a data source&apos;s row limit. Chunks are back-to-back windows with no gaps or overlaps. Runs execute on Cribl, keep
          going when you close the browser, and can deliver their events to Stream, a Lake cache, or a Lake or Lakehouse dataset.
        </p>
        <p>
          New here? <em>Welcome</em>, at the top of the menu, shows what the app is for (the app opens on it until you choose <em>Don&apos;t show again</em>, then on <em>New run</em>; choose <em>Show at startup</em> in the same place, or tick <em>Show this page when the app starts</em> at its foot, to bring it back), with an interactive example run you can change. <a href="#how-it-flows">How each delivery moves data</a> below has an animated diagram for every delivery; pick its size (S, M, L, Full width), drag the width slider beside them for any size between, or choose <em>Minimize</em>, and the app remembers it. On New run, Welcome and a run's page, <em>Pop out</em> moves the diagram into its own window that keeps updating; <em>Back to the app</em>, or closing that window, puts it back (allow pop-ups for your Cribl page if nothing opens). Choose <em>Take the tour</em> above, or <em>Tour</em> in the menu, for a walk through the real screens: each step opens its page, dims the rest around what it points at and puts a short card beside it (<em>Back</em>, <em>Next</em>, <em>Skip tour</em>; Esc ends it). In preview mode it fills in a Stream Replay run and opens a made-up run&apos;s page. Moving between New run&apos;s steps always puts the step&apos;s header just below the pinned bar, with the keyboard focus on it; a blocked <em>Next</em> shows why at the top of the step and puts you on the first field to fix. Point at any small <strong>?</strong> in the app
          to see what that area does.
        </p>

        <h2>What you can do</h2>
        <ul>
          <li><strong>Search a long range without hitting limits.</strong> Split months of data into chunks that each fit the row limit, run a few at a time, and retry the ones that fail.</li>
          <li><strong>Stream Replay.</strong> Replay archived data through Cribl Stream: a Collector in a Worker Group reads each chunk&apos;s window (a saved Collector, a Cribl Lake dataset or an S3 bucket) and Stream sends it to a Destination or through its Routes. No search runs.</li>
          <li><strong>Send to Stream.</strong> Search each chunk and send the results to a Stream Worker Group with <code>| send</code>.</li>
          <li><strong>Collect, check, then deliver.</strong> Stage every chunk in a temporary Cribl Lake dataset, verify the totals, then deliver once, with no duplicates, to one or more destinations at the same time.</li>
          <li><strong>Export to a dataset you keep.</strong> Write events to a Cribl Lake dataset or a Lakehouse (Search) dataset, existing or new, with exact per-chunk counts.</li>
          <li><strong>Migrate to Lakehouse.</strong> Copy a Cribl Lake or Amazon S3 dataset into a Lakehouse dataset, chunk by chunk, creating the engine and dataset if needed.</li>
          <li><strong>Migrate from Splunk.</strong> Copy data out of Splunk Cloud or Splunk Enterprise through Splunk&apos;s search API, one call per chunk or a search job read page by page, or from archived buckets on S3. On Splunk Cloud, data archived in DDAA can be restored first. See Migrating from Splunk.</li>
          <li><strong>Re-partition by hour.</strong> Rewrite a source partitioned only by day, such as Amazon Security Lake, into a Lake dataset partitioned by hour, with each event filed under its own time.</li>
          <li><strong>Summarize a long range.</strong> Run an aggregation over a long range as a chunked run, or build a summary from a dataset&apos;s fields.</li>
          <li><strong>Explore datasets.</strong> See every Search dataset&apos;s fields, types and top values, search it, set up Dataset Intelligence, and delete datasets you created.</li>
          <li><strong>Manage search jobs.</strong> Open any search job in the app: results, events, fields, rerun read-only, and search its results with <code>$vt_results</code>.</li>
          <li><strong>Send several datasets at once.</strong> Pick more than one dataset and every chunk reads them all in one search, so their events go to the same destination together.</li>
          <li><strong>Schedule runs.</strong> Start a run later, or repeat one every few hours, days or weeks over the period that just ended. Keep as many schedules as you need.</li>
          <li><strong>Get help with the query.</strong> Query tips flag slow or risky syntax and fix it in one click, and <em>Ask Chunker</em> (Cribl AI Copilot) writes queries from plain English and recommends how to replay or export the data.</li>
          <li><strong>Pause and resume.</strong> Pause a run to stop new chunks starting, and resume it later from where it stopped.</li>
          <li><strong>Run on Cribl.</strong> A server-side engine drives every run once a minute with the app&apos;s approved permissions. Several runs can go at once.</li>
          <li><strong>Reuse a setup.</strong> <em>Save as template</em> keeps a run&apos;s settings under a name; start new runs from it on the Templates page or in New run.</li>
          <li><strong>Catch late data.</strong> Recount every chunk some minutes after the run ends and see which windows gained events.</li>
          <li><strong>Keep a copy.</strong> <em>Continuous Copy</em> keeps a Lake or Lakehouse dataset copied from another, window by window as new data arrives, catching up on the past first if you like.</li>
          <li><strong>Benchmark a source.</strong> <em>Benchmarks</em> copies a source into Lake and Lakehouse, times the same plain-language searches on each and writes a report at three levels, with PDF, CSV, Markdown and JSON exports.</li>
          <li><strong>See and clean up what the app made in Stream.</strong> <em>Stream map</em> draws the app&apos;s Routes, Destinations, Collectors and rulesets beside what links to them, and its inventory removes the unused ones and can put them back. <em>Cleanup</em> lists Lake, cache and alert left-overs.</li>
          <li><strong>Bring back a deleted run.</strong> <em>Runs &gt; Archive</em> keeps a copy of every deleted run to restore or export.</li>
          <li><strong>Watch a run in pictures.</strong> <em>Visualizations</em> and a run&apos;s <em>Flow</em> tab draw it as trains, bands, a chunk calendar, a conveyor or a 3D river.</li>
          <li><strong>Play while it runs.</strong> The <em>Arcade</em> has six games fed by a real or pretend run: Chunkalicious, Chunk Breaker, Chunkman, Chunkeroids, Chunkaga and a Replay challenge, with the run&apos;s status and controls on top.</li>
          <li><strong>See the engine&apos;s health.</strong> The Health page shows when the engine last worked, its API calls and errors by area, and what each waiting run is waiting for.</li>
        </ul>

        <h2 id="how-it-flows">How each delivery moves data</h2>
        <p>
          A run goes through up to six steps: pick the data, plan the chunks, run the searches, validate (check the counts), deliver,
          and notify. Validate is there only when the run validates (Verify counts, a Lake cache or a tagged export); without it the
          diagram has five, and a chunk that hits the row limit or drops events shows on the search step instead. What happens at the check and delivery steps depends on the delivery you choose. Each diagram below plays an
          example run with made-up data (nothing touches your Cribl data); click a step to read what it does. New run shows the
          same diagram for the run you are setting up, and every run page shows it live. The Notify box (all of it, wrapping onto more lines when it is long) says when the run notifies and
          what each target gets: email to its recipients, a Slack message, a PagerDuty incident, a webhook call, an Amazon SNS message
          or a message in the Cribl bell.
        </p>
        <h3 id="flow-lake">Cribl Lake cache: collect, check, then deliver</h3>
        <p>Best when the totals must be proven before anything lands, or when one read should feed several destinations.</p>
        <DeliveryExplainer method="lake" />
        <div className="flow-demo-card"><FlowDemo method="lake" fixed /></div>
        <h3 id="flow-collect">Stream Replay: a Collector in Stream</h3>
        <p>For replaying archived data through Stream when no search is needed: each chunk is one Collector run in the Worker Group,
          and Stream sends the events on (see <a href="#stream-replay-collector">Stream Replay</a>).</p>
        <DeliveryExplainer method="collect" />
        <div className="flow-demo-card"><FlowDemo method="collect" fixed /></div>
        <h3 id="flow-direct">Direct to Stream</h3>
        <p>Fastest search-based way to Stream: every Search executor sends in parallel, and Stream routes the events wherever they need to go (Lake,
          Lakehouse, a SIEM or any other Destination). New run checks the Worker Group has room, and the run slows down when Stream backs up
          (see <a href="#stream-replay">Stream capacity</a>).</p>
        <DeliveryExplainer method="direct" />
        <div className="flow-demo-card"><FlowDemo method="direct" fixed /></div>
        <h3 id="flow-export-lake">Export to a Lake dataset</h3>
        <p>Keeps the events in a Cribl Lake dataset, new or existing, with exact per-chunk counts from the event tags.</p>
        <p id="export-pacing"><strong>Export pacing.</strong> Heavy exports side by side can make Cribl Search drop searches
          (<em>Error running search: Unable to connect to host</em>). By default an export runs one chunk at a time: the next starts
          only after the last search has finished, plus a 10-second pause (60 seconds before 1.3.80), and recommended chunks hold at most 500,000 events.
          Settings &gt; <em>Export pacing</em> has the defaults; New run (Expert, How it runs) and <em>Pacing</em> on the run page change
          them per run. Every export waits for each chunk unless the run turns it off, also Run again of an older run; turning it off
          is saved with the run. When Cribl drops a search or it times out, the run drops to one search at a time on its own, and a
          chunk that times out twice is split in half by time before its next attempt. A chunk whose search runs a Cribl Search
          worker out of memory (<em>Last few GCs</em> in its error) is split in half at once, for any delivery, and its halves are
          split again if they run out of memory too, down to the smallest chunk size. <em>Retry</em>, <em>Retry failed</em> and{' '}
          <em>Re-run failed</em> split such chunks the same way instead of running the same window again. If chunks still fail, make
          them smaller: a view that expands every record can be heavy even at 100,000 events.</p>
        <p id="export-resume"><strong>Resume a chunk that fails part-way.</strong> Lake can't delete events. With tags on and an{' '}
          <em>Event ID field</em> (a field unique per event, such as CloudTrail&apos;s <code>eventID</code>; Test query suggests one),
          Chunker counts what the failed attempt wrote, waits until two counts 30 seconds apart agree, and the next attempt writes
          only the rest (<code>join kind=leftanti</code> on that field), so nothing is written twice. A Cribl join reads at most
          50,000 events from its right side, so a chunk whose failed attempt wrote more than 40,000 is split into parts by event ID
          (<em>part 2 of 4</em>), each skipping its own share. Without the field, Chunker reads one event the failed attempt wrote and picks a field unique per event
          from it (such as <code>eventID</code> or <code>uuid</code>); only when none is there does a retry write the chunk again, and the Validation tab
          reports the duplicates with a query that excludes them; without tags, the chunk waits for you.</p>
        <DeliveryExplainer method="export-lake" />
        <div className="flow-demo-card"><FlowDemo method="export-lake" fixed /></div>
        <h3 id="flow-export-search">Export to a Lakehouse dataset</h3>
        <p>Migrates Lake or S3 data into Lakehouse, creating the engine and dataset if needed.</p>
        <DeliveryExplainer method="export-search" />
        <div className="flow-demo-card"><FlowDemo method="export-search" fixed /></div>
        <h3 id="flow-search">Search only</h3>
        <p>Runs the searches and keeps the results in Cribl Search history, for summaries and investigations that send nothing.</p>
        <DeliveryExplainer method="search" />
        <div className="flow-demo-card"><FlowDemo method="search" fixed /></div>

        <h2 id="preview-mode">Preview mode</h2>
        <p>
          <em>Preview mode</em> in the menu lets you try the whole app with made-up data. Nothing runs in Cribl or Splunk and nothing is
          saved in your workspace: every call the app would make goes to a pretend Cribl in your browser. Everything is set up as if it
          were perfect: Splunk Cloud is connected (with DDAA restores), so is every other tool, and there are sample Lake, S3 and
          Lakehouse datasets, a Stream Worker Group and notification targets. Test query, Recommended chunks, Splunk&apos;s index list and
          the restore steps answer with believable results, runs finish in a minute or two, a DDAA restore is ready in seconds, and counts
          always add up. Alerts are shown but never sent, and Ask Chunker isn&apos;t available. The sample datasets have familiar names
          (<code>firewall_logs</code>, <code>web_access</code>, <code>dns_logs</code>, <code>windows_security</code>, <code>okta_auth</code>,
          <code>cloudtrail_archive</code>); the app&apos;s own connection datasets (<code>chunker_…</code>) are hidden from the lists.
          Cancel and Delete in Jobs and logs work, running searches too. A banner that stays at the top of every page,
          <strong>PREVIEW MODE: made-up data, nothing is real</strong>, and an orange frame around the app say you are in preview,
          with <em>Start over</em> (back to the sample setup, starting from Welcome) and <em>Leave preview</em>. Preview runs stay in that browser tab until you
          leave preview or close it; your real runs and settings are untouched.
        </p>
        <h2>Pages</h2>
        <h3 id="page-runs">Runs</h3>
        <p>
          The home page. Cards show runs going now (and chunks left), runs that need attention, Lake cache runs ready to send, and
          events moved. <em>Start from a goal</em> lists nine common jobs (Stream Replay, first as the fastest way to move data, then Search a long range, Collect, check, then deliver, Summarize a long range, Send to Stream, Export to a Lake Dataset, Migrate to Lakehouse, Keep a copy, Re-partition by hour), each opening New run with the delivery chosen, and <em>Migrate from another tool</em> is one tile (one button on the Runs list): pick it, then the tool on the next step (Splunk, Exabeam, Grafana, Elastic, Datadog, Databricks, Cortex XSIAM, Any API). A migration chooses where the data comes from, not where it goes: step 3 offers every delivery (a Lake dataset to start with, Lakehouse, Stream, a Lake cache or Search only). On New run, and in Welcome&apos;s How it works, the goals are tiles
          that say which delivery each one uses; picking one explains it underneath: what it does, why you&apos;d choose it, what to
          watch for and what is left afterwards. The Delivery choice and Welcome&apos;s example run show the same explanation. The table
          lists every run with status, progress, delivery, time range and events. Filter by text or status, open a run, use the row
          menu to run it again, use the trashcan on its row, or select runs and choose <em>Delete runs</em> (you can also delete their search jobs).
        </p>
        <p>
          A Continuous Copy&apos;s runs, and a repeating schedule&apos;s once it has started two, are one row instead of many. The row shows
          the copy or schedule&apos;s name and query, its runs by status (completed, failed, running, stopped), a strip of its newest 24
          results (green completed, red failed, blue running), the range covered (for a copy: copied up to, and windows waiting), events
          across all its runs, and <em>Pause</em> or <em>Resume</em>. Select the name, or <em>N runs</em>, to open it: <em>Back to all
          runs</em>, its counts (Failed, Stopped, Running, Completed, Total), the window, the copied-up-to mark and the next check, and
          its own runs, which you can filter, open, run again or delete like any others. Selecting a group row for <em>Delete runs</em>
          selects all its runs.
        </p>
        <p>
          Every main page starts with a short intro: what the page is for, what the job is like without Chunker, and what Chunker does
          about it. <em>Hide</em> folds it to one line (<em>Why this page</em> opens it again), remembered for you.
        </p>
        <h3 id="page-templates">Templates (from New run)</h3>
        <p>
          Opened from New run: <em>Start from a template</em> lists them under the goals, and <em>Manage templates</em> opens this page. Run settings you saved with <em>Save as template</em> (in New run, or on a run&apos;s <em>…</em> menu). <em>Start a run</em> opens New
          run with every setting filled in and a range of the same length, ending at the last whole hour; change anything before you
          start. New run also lists your templates under <em>Start from a template</em>. <em>Export</em> gives the templates as JSON
          (copy or download) and <em>Import</em> takes that JSON in another organization, adding each as a new template. Templates are
          shared by everyone who uses the app here, and an export includes extra fields and URLs as saved, so check them before sharing.
        </p>
        <h3 id="page-archive">Run archive (from Runs)</h3>
        <p>
          <em>Archive</em> at the top of Runs (1.3.111) lists a copy of every run deleted in the app: its settings, time range, chunks,
          counts, errors, Stream setup and activity. No events are kept, and runs hold no sign-ins. <em>Run again</em> opens New run with
          its settings over the same range. The <em>…</em> menu has <em>Restore to Runs</em> (the run comes back as it ended and nothing
          starts by itself; one deleted while still going comes back canceled, so <em>Retry</em> picks up its unfinished chunks),{' '}
          <em>Download report</em>, <em>Save as template</em>, <em>Export</em> and <em>Delete from archive</em>. <em>Export</em> downloads
          the archive (or the selected runs) as a JSON file, a backup you can keep outside Cribl; <em>Import</em> adds such a file to the
          archive, here or in another organization, and nothing runs until you restore or run one again. A template keeps settings under
          a name; the archive keeps what one run did, so you can redo or compare that test. <em>Settings &gt; Run archive</em> turns it
          off or sets how many to keep (the newest 500 by default) and for how long (90 days). Runs a schedule or a continuous copy
          removes are not archived.
        </p>
        <h3 id="page-health">Health</h3>
        <p>
          Whether the server-side engine is working: when it last did work, how many runs are waiting, its Cribl API calls, errors and
          throttles by area (Search, Stream, Lake, Lakehouse, KV, alerts, AI), its 20 most recent errors, and each waiting run with why:
          your commit and deploy in Stream, another run changing the same Worker Group, Cribl throttling new searches, a setup error, or a run
          saved by a newer version of the app (shown, but not driven, until you upgrade). It refreshes every 30 seconds. Choose an area&apos;s
          <em>Errors</em> count to see its recent failed calls: the time, method, path and HTTP status, what it means, Cribl&apos;s message,
          and whether it is <em>Expected</em> (handled by the app, such as 404 on a KV key not saved yet or 409 on something that already
          exists) or <em>Needs a look</em>. Each engine error has an <em>In Logs</em> link. <em>Alert searches</em>
          lists the app&apos;s alert saved searches, when each last alerted and when the app deletes it, with <em>Delete</em>.
        </p>
        <h3 id="page-logs">Jobs and logs: Logs</h3>
        <p>
          The Logs tab of <em>Jobs and logs</em>. This app&apos;s lines only, and nothing else from Cribl: every search the app started (run chunks, deliveries, count checks
          and the alert searches) with how it ended, how long it took and how many events it found; each time Cribl sent an alert
          notification, with the alert rows; the app&apos;s server-side engine; and each run&apos;s own log. Pick a time range, turn on
          <em>Warnings and errors only</em>, filter by area or text, and choose <em>Details</em> for the full query or message. A run&apos;s
          … menu opens <em>Logs: searches, errors and alerts</em> for just that run, and Health links to the warnings and errors. Cribl&apos;s
          lines come from the <code>cribl_internal_logs</code> dataset, searched as you, so you need a role that can read it; they
          appear about a minute after they happen.
        </p>
        <h3 id="page-schedules">Schedules</h3>
        <p>
          Every scheduled run: what it repeats, whether it is on, when it starts next and what it started last (select the time to
          open that run). Turn a schedule off or on with its switch, open its settings in New run, or delete it. Deleting a schedule
          never touches the runs it already started.
        </p>
        <h3 id="page-copies">Continuous Copy</h3>
        <p>
          The menu item <em>Continuous Copy</em> (address <code>/copies</code>) lists every <em>Keep a copy</em>: the window it copies, whether it is copying, up to date, behind or paused, how far it has copied
          (<em>Copied up to</em>), how many complete windows wait, and its last window (select it to open that run). Select a copy&apos;s
          name for every window it copied, skipped or copied again, with events and runs. <em>Pause</em> stops new windows (a window being
          copied finishes); <em>Resume</em> catches up from the mark within a minute. <em>Skip a window</em> moves the mark past the next
          window without copying it, for a window that can&apos;t be copied; it is recorded. <em>Edit</em> changes the name, catch-up,
          the behind alert, late recount and alerts (the window stays: make a new copy for another). <em>Delete</em> stops the copy and
          never deletes what it copied.
        </p>
        <p>
          To make one, pick the goal <em>Keep a copy</em> in New run, choose the source and the Lake or Lakehouse dataset to copy into,
          and press <em>Start copy…</em>. Choose the window (an hour by default), the wait for late data (10 minutes), and where copying
          starts: the first event, a date, or now. More than 24 windows of the past are copied first in one run of your chunk size, which
          you confirm. Then each check starts one small run over the windows that are complete and not copied, one search per window, at
          most 4 per run (<em>Catch up</em>); while more wait it checks again every minute. The mark moves only as far as the run&apos;s
          completed windows reach unbroken, so a failed window is copied again. Exports are tagged, so a window copied again writes only
          what is missing. When more than 3 windows wait after the copy has kept up once, Cribl&apos;s System Messages say it is behind,
          at most every 6 hours. A copy deletes its finished runs beyond the newest 48 (never the data). On Runs, all of a copy&apos;s runs
          are one row (see Runs).
        </p>
        <h3 id="page-benchmarks">Benchmarks</h3>
        <p>
          <strong>Comparing datasets you already have (1.3.127).</strong>
        </p>
        <ul>
          <li><em>Datasets and time</em> comes first: pick every dataset to compare, up to nine, searched as they are. The first is the
            baseline; <em>Make baseline</em> changes it.</li>
          <li><em>Searches</em> comes second.</li>
          <li><em>Copies</em> is optional and off by default. It copies the baseline into new Lake or Lakehouse datasets too.</li>
          <li>From <em>Runs</em>, select runs and press <em>Benchmark searches</em>. For each run, choose its source (the dataset it read), its
            destination (the Lake or Lakehouse dataset it wrote) or both. Where the runs&apos; ranges overlap, every dataset is searched over the
            overlap. Otherwise each can be searched over its own run&apos;s range, and the report says so.</li>
          <li>When the baseline holds arrays of records (CloudTrail&apos;s <code>Records</code>), each dataset holding them can be searched with the
            array as it is (<code>array_length</code> counts the records, a term match finds a value), with <code>mv-expand</code> (one row per
            record), or both.</li>
          <li>Each dataset is counted first. One with no events in its window stops the benchmark before any search (pick another
            window or dataset, or <em>Search anyway</em>), so an empty dataset is never timed as the fastest.</li>
          <li>Searches run one at a time. When Cribl spins up compute for one, it is stopped once compute is up and started again, so spin-up
            is never timed; the spin-up shows apart.</li>
          <li>The report opens like a review: a verdict, the ranking and a <em>Comparison</em> table of every dataset against every test, the
            fastest marked, with the totals below. The PDF, HTML and Markdown exports open the same way.</li>
          <li>The time range has <em>All time</em> (from the first event, found without reading the data), quick ranges ending 5 minutes ago,
            the Local/UTC switch and Copy and Paste, as in New run.</li>
        </ul>
        <p>
          <strong>Filling in, charts, a sample and your own searches (1.3.128).</strong>
        </p>
        <ul>
          <li>A cell reading <em>not run yet</em> has no time: the plan left it out (Records as arrays repeats the dataset&apos;s own search
            where it can&apos;t ask a question its own way, marked <em>same search as …</em>), it was added later, or the benchmark stopped.
            <em>Run the N not run yet</em> fills every one, <em>Run it</em> in a cell fills one, and <em>Re-run the N failed</em> runs failed
            and timed-out searches again. They run one at a time and only read.</li>
          <li><em>Performance at a glance</em>, under the Comparison table: <em>Search time</em> (a bar per dataset for every test),
            <em>Times faster</em> (against the baseline, with the 1× line) and <em>All tests in a row</em>. Every bar carries its value and
            each dataset keeps its colour. The legend sits on the chart, at the top. The HTML and PDF exports draw the same charts.</li>
          <li><em>Rename…</em> (also <em>Rename datasets…</em> above the Comparison table) sets the benchmark&apos;s name and the name each
            dataset shows in the report, the charts and every export; leave one empty for the app&apos;s name. The datasets keep their ids.
            Drag the edge of a Comparison header to make a column wider or narrower.</li>
          <li><em>Add searches…</em> adds built-in searches the benchmark doesn&apos;t run yet, or ones from your Search library. They run once on
            every dataset over the same window, on the same copies, and join the report.</li>
          <li><em>Add datasets…</em>, on a finished or stopped benchmark, adds new columns to the same report: datasets already in Search
            (a Lakehouse dataset you have, say), searched as they are, or a new Cribl Lake or Lakehouse copy of the baseline, made the way
            the benchmark&apos;s copies are. Only the new datasets are counted, then every test runs on them over the same window; the
            times already in the report stay. Lakehouse keeps an event&apos;s own time only inside its expected range (by default the last
            30 days), so a copy of an older window can be re-timed; the count check says so.</li>
          <li><em>Sample report</em> on Benchmarks opens a finished benchmark of Amazon S3 federated search against a Lakehouse copy of 24
            hours of CloudTrail. Its numbers are illustrative, not measured, and it says so first, on the page and in every export.</li>
          <li><em>Search library</em> (<code>/benchmarks/library</code>) keeps your own performance searches: KQL with
            <code>{'{{dataset}}'}</code> where the dataset goes, plus tokens for the benchmark&apos;s fields (<code>{'{{groupBy}}'}</code>,
            <code>{'{{needle.field}}'}</code>, <code>{'{{needle.value}}'}</code>, <code>{'{{filter.field}}'}</code>,
            <code>{'{{filter.value}}'}</code>, <code>{'{{timeBy}}'}</code>, <code>{'{{n}}'}</code>, <code>{'{{span}}'}</code>). New
            benchmark lists them under <em>From your Search library</em>. <em>Edit a copy</em> beside a built-in search starts from its
            query, and your copy is picked in its place from then on. <code>export</code> and <code>send</code> are refused. A benchmark
            keeps its own copy of every search it ran, so library changes never change a report.</li>
          <li>The Benchmarks table lists every dataset of each benchmark (baseline first, copies marked). Its row menu opens or deletes
            one, and selecting rows deletes several. A running benchmark is stopped first; the datasets it searched are never touched.</li>
          <li>A count that runs out of time holds the benchmark with <em>Count again</em>: pick a longer timeout (up to 240 minutes) for
            every count and search, and it counts again.</li>
          <li>Ask Chunker can fill the empty cells and re-run failed searches too (it asks first).</li>
        </ul>
        <p>
          The Search panels (a run's <em>Results</em> tab, a dataset's <em>Search</em> tab, the Collector job viewer) use the same picker,
          with <em>All time</em> over the dataset being searched. The run's range, <em>Since the run started</em> and a chunk's window are
          under <em>Suggested</em>.
        </p>
        <p>
          The menu item <em>Benchmarks</em> (address <code>/benchmarks</code>) shows how much faster the same searches are on Cribl Lake and
          Lakehouse than on the source. <em>New benchmark</em> has four steps. <em>Source and time</em>: any Cribl Search dataset (S3 and other
          federated datasets, Lake or Lakehouse) and a window; <em>Check the source</em> samples 200 events, counts the window and lists the
          fields with their cardinality, and says when each event holds an array of records (CloudTrail&apos;s <code>Records</code>).
          <em>Copies</em>: with an array, keep each event whole, split it into one event per record, or both; into Lake (JSON or Parquet),
          Lakehouse (an engine) or both. Each copy is a new dataset <code>chunker_bench_…</code>, kept 7 days, filled by its own run on Runs.
          <em>Searches</em>: a checkbox per test, each with a plain title, what it shows and its query (Show N events, Count the events, Count
          the records, Count by a field, Find one value of a high-cardinality field, Events over time, Search a term anywhere, Filter then
          count, Distinct values, Top 10, Newest N, Few columns, A narrow slice of time, and your Search library searches), the fields they use, N, rounds and
          the timeout. <em>Review and start</em> lists every write and asks once.
        </p>
        <p>
          The searches start only once every copy holds what the source holds (whole copies: its events; split copies: one event per record;
          every time inside the window). A copy that differs holds the benchmark until <em>Search anyway</em> or <em>Stop</em>. Searches run
          one at a time, every test on every dataset per round, in a rotating order. The time is Cribl&apos;s own, from the job starting to
          completing; waiting for compute is shown apart. Record questions are asked of every dataset: whole events unroll their array at
          search time first. Answers are compared, and a failed or timed-out search is never given a time. Speedup is the source&apos;s median
          time divided by the dataset&apos;s; the overall figure is the geometric mean.
        </p>
        <p>
          The report reads at three levels: <em>Executive</em> (the headline, three numbers, one chart and what it means), <em>Intermediate</em>
          (each search, a bar per dataset and why one is faster) and <em>Expert</em> (method, environment, every query and median, first and
          later rounds, wait for compute, events read, answers). <em>Export</em> gives PDF (print the report window to PDF; where the frame
          refuses a window, the HTML downloads to print), HTML, CSV (one row per search), Markdown and JSON. <em>Run the searches again</em>
          adds rounds on the same copies; <em>Delete copies…</em> deletes the benchmark&apos;s own datasets after you type DELETE. Nothing is
          deleted by itself.
        </p>
        <p>
          Ask Chunker can run benchmarks too. Ask, for example, <em>benchmark CloudTrail_V2 for the last full hour into Lake and
          Lakehouse</em>: Chunker checks the source the same way New benchmark does, says what it found (events, an array of records, the
          suggested searches) and asks whether to keep events whole, split them or both. It then shows what Start would write and starts
          only after you approve. It can also list benchmarks, read a report (the headline and each search&apos;s times), stop one, search
          anyway past a copy that differs, and run the searches again. Deleting copies stays on the benchmark page.
        </p>
        <h3>New run</h3>
        <p>
          New run opens <strong>step by step</strong>: three steps, <em>Sources</em> (where the data comes from: datasets or another
          tool, the time range and the query), <em>Processing</em> (the chunks, timing and the checks that prove every event arrived) and
          <em>Destinations</em> (where the events go and who hears about it, then Review and Start), one section at a time. <em>Previous</em>, <em>Cancel</em> and <em>Next</em> (on the last step <em>Save as template</em>, <em>Schedule…</em> and <em>Start run</em>) sit in a bar pinned to the bottom of the window, so they stay in view however long a step is; the page header and the steps stay pinned at the top, and the Summary column on the right stays in view and scrolls on its own. <em>Next</em> opens the new step at its top without scrolling the page about. In Sources, <em>Run name</em> comes after <em>Datasets</em> and names itself after the goal and the datasets you pick (for example <code>Replay_to_Stream_firewall_logs_202612131525</code>) until you type your own. Each step&apos;s purpose is one line
          under the steps. Once you pick a goal, its tiles fold to one line (<em>Goal: Migrate from Splunk</em>, <em>Change</em>), and
          step 3 shows the delivery the goal chose as one line until you choose <em>Change</em>. <em>Start from a template</em> sits
          under the goal tiles, with <em>Manage templates</em> for importing, exporting and deleting them. Migrating from Splunk, step 1
          is one card: once connected, the connection is one line (<em>Splunk Cloud · host · data in Splunk</em>, <em>Change</em>), and
          the SPL built from What to copy is one line with <em>Edit SPL</em>. Step 2 shows the time range from step 1 as one line. The time range is in step 1 for every source, Stream Replay included (1.3.119), because every check there (Test query, Check access, the sample check) reads it; All on one page puts it in Sources too. Partition
          time shows in step 2 for day-partitioned sources and the re-partition goal; otherwise it waits, with Event tags, under
          <em> Advanced</em>. Below the step, a preview of the run (open to start with; <em>Minimize</em> folds it, and the app remembers)
          draws your datasets, chunk dates, parallel searches at a time and destinations, and plays the run as an animation, labelled
          <em> Preview</em> because nothing runs until you start it. Click any box in the preview to jump to its step. It fills in as you go: steps you haven&apos;t reached yet are drawn dashed, <em>Not chosen yet</em>, with the wizard step that sets them. <em>Pick the data</em> shows what the run reads: Splunk indexes from your SPL, or the tool and what it copies. The last step
          lists every choice with a <em>Change</em> link, then <em>Start run</em> or <em>Schedule…</em>. <em>Still needed</em>, in the
          Summary, groups what blocks Start by the step it is fixed on, each with the step&apos;s number and a <em>Go to step</em> link:
          the current step&apos;s first, then later steps, so a reminder about a later step (such as choosing a Stream Destination) says
          where it belongs. Choose
          <strong> All on one page</strong> at the top right to see every setting at once, as before; both layouts edit the same run.
          The sections:
        </p>
        <ul>
          <li><strong>Search.</strong> Name the run and write the KQL query. The dataset picker sets <code>dataset=&quot;…&quot;</code>; pick several to read them together (see Several datasets in one run). <em>Fields</em> chooses which fields reach the destination, renaming or combining them across datasets, or adds a count by a field. <em>Test query</em> runs the query over <em>Test over</em>. For Cribl datasets the default is <em>All time</em>: <code>| limit 20</code> with no sort, so Cribl stops at the first 20 events it finds, wherever they are (<em>Events to read</em> sets another number, 10 to 10,000; the first 5 show, <em>Show all</em> shows the rest); the result says when those events start and end, and <em>Use this time range</em> sets the run to them (whole hours), so you don&apos;t have to guess a range that holds data. It shows 50 events at first, with <em>Show all</em>. Splunk, other tools, Generic HTTP API datasets and queries with <code>{'{{earliest}}'}</code> use the run&apos;s time range instead (all time would ask the remote API for everything). Or pick the run&apos;s time range, the first chunk&apos;s window or a recent span, with <code>| limit 20</code>. Nothing is sent. It shows the window it used and the query as it ran, and the 20 sample events in a short box with its own scroll bar. For a <strong>Generic HTTP API</strong> dataset Cribl doesn't pass the time range on to the API, so pass it as arguments with time tokens: <code>startTime='{'{{earliest}}'}' endTime='{'{{latest}}'}'</code>. Every search the app starts fills in its own window (ISO 8601 in UTC; add <code>:ms</code>, <code>:epoch</code>, <code>:epoch_ms</code> or <code>:date</code> for other formats). Or compute them in KQL, which also works in Cribl Search: <code>let startISO = strftime(earliestTime(), '%Y-%m-%dT%H:%M:%SZ');</code> before the dataset, then <code>| where startTime == startISO</code>; <code>earliestTime()</code> and <code>latestTime()</code> follow each chunk&apos;s window. New run reads the dataset&apos;s provider: when its endpoint takes a start and end time the query doesn&apos;t pass, it adds them as <code>{'{{earliest}}'}</code> and <code>{'{{latest}}'}</code> by itself (<em>Undo</em> takes them out), so you keep setting the range above the query. It warns when the endpoint takes no time range (Cribl stamps events without a time of their own with the window&apos;s end, so every chunk would deliver them again; use one chunk), and Test query says when every event was stamped that way. Every other argument the provider uses must be set in the query (Exabeam: <code>exaFilter='…'</code>): Cribl fails the search otherwise (&quot;must be set to exact values by Provider&quot;), and the notice and the error name what&apos;s missing. Fixed dates get <em>Use time tokens</em>. <em>API limit per request</em> is for APIs that return at most N events per call and can&apos;t page (Exabeam: 3,000): chunks stay at half of it, and a chunk that returns N is marked cut off by the API. Other datasets (S3, Lake, Lakehouse) need nothing. <strong>Event size (1.3.103).</strong> Under the test events, New run checks them against the dataset&apos;s datatype. An event longer than its <em>Max Event Bytes</em> (65,536 by default for v2 datatypes, 51,200 for v1 rulesets) is cut into pieces of exactly that size, each marked <code>__isBroken</code>, so a copy would hold broken events. When it finds pieces, or events close to the limit, it says so and offers <em>Raise the limit</em>. That sets your own datatype&apos;s limit, or, for one of Cribl&apos;s, makes a copy named <code>chunker_&lt;id&gt;_large</code> and points the dataset at it. It only does this after you confirm, and says exactly what changes. <em>Check every event in the test window</em> runs one summarize over the whole window instead of the sample. Events longer than the limit are flagged too, even when they came back whole (1.3.106): a sample can return whole multi-MB CloudTrail files on a 64 KB datatype, but real runs over that data failed until Max Event Bytes was raised, and ran cleanly after. If very large events, JSON above all, are cut or chunks fail, check the dataset&apos;s datatype first, and raise it here or in Cribl Search (Data &gt; Datatypes). Cribl&apos;s built-in datatypes can&apos;t be edited: clone one or create a new one, set Max Event Bytes on it, and point the dataset at it, which is what Raise the limit does for a built-in one. Search results hold at most 2 MB of an event, so a test event of exactly 2 MB reads as <em>at least 2 MB</em> (1.3.104). Problems with the query (for example an <code>export</code> or <code>send</code> already in it) show under the query, followed by <em>Query tips</em>. <em>Ask Chunker</em> opens a conversation with the Cribl AI Copilot.</li>
          <li><strong>Time range.</strong> One range, picked the way Cribl Search picks it, in Local or UTC time. Click the range for <em>Quick selections</em> (Last 5 minutes to Last 90 days) and the <em>Relative</em> tab (Search's relative times, such as <code>-7d</code>, <code>-1h@h</code>, <code>@w</code> or <code>now</code>; <code>@</code> snaps to the start of a unit; or a date, typed or picked with the calendar button in Earliest and Latest, which keeps the time of day; « and » step a year, ‹ and › a month), <em>Date range</em> (From and To, typed in 24-hour time or picked on the same calendar) or <em>Around</em> (a time, plus or minus a span), then <em>Apply</em>. Relative times are fixed when you apply them. The buttons beside it (1h, 4h, 24h, 7d, 30d) are quick ranges. Beside the range are <em>Copy date range</em> and <em>Paste date range</em> (always shown, in Easy too): they use Search&apos;s own format, so a range copied in Search&apos;s time picker, in a run&apos;s summary (its copy button beside the time range) or in any other picker in the app pastes here and back, with its time zone. If the browser blocks the clipboard, click the range and press ⌘V or Ctrl+V, or paste it into Earliest. <em>All time</em> works for Stream Replay too (1.3.120): once the source is set, the app finds where its data starts by itself, from the Lake or Search dataset, or for a Collector whose path holds the date (time tokens) with read-only list runs that ask whether any file is older than a day, a year at a time and then by halves; each is cancelled once it answers. A path without time tokens has no All time. All time can be picked before the source is chosen, or while the first event is still being found (1.3.121): the range moves to the first event as soon as it is known. The range button reads All time while it waits and once it is applied, and another source moves it to that source&apos;s first event (1.3.122). New runs start with one whole hour that ended at least an hour ago (at 14:20, 12:00 to 13:00), so late events have arrived. Quick ranges end 5 minutes ago, because the newest events may still be arriving; a note says so and offers <em>End now instead</em>. An end within 5 minutes of now shows a warning with <em>End 5 minutes ago</em>. Set Latest to <code>now</code> to end the run at the minute you press Start. The goal and template pickers show on step 1 only. <em>Recommended chunks</em> (on by default) sizes the chunks for you and shows a table of other sizes with what to expect from each. <em>Smaller chunks</em> and <em>Larger chunks</em> step the size, and <em>Use</em> picks a size from the table. Run order (oldest or newest first) and parallel searches at a time can be set by hand.</li>
          <li><strong>Delivery.</strong> Direct to Stream, Cribl Lake cache, Export to a Lake dataset, Export to a Search (Lakehouse) dataset, or Search only. Each has its own options, described under Delivery below.</li>
          <li><strong>Limits, retries and extra fields.</strong> The row limit to watch for, automatic retries, how long before a chunk is canceled, auto-split, and extra fields added to every event.</li>
          <li><strong>Chunk plan and Summary.</strong> Every window, and a summary of what will happen. Start (or Ctrl+Enter, Cmd+Enter on a Mac) once nothing needs fixing, or choose <em>Schedule…</em> to start it later or on repeat.</li>
        </ul>
        <h3>Across all runs</h3>
        <p>
          The Runs page adds up the runs created in the last 24 hours, 7 days, 30 days or all time: runs by delivery, data searched
          (bytes and events read, from Cribl job metrics; the hint says how many chunks Cribl measured), events found, delivered and
          dropped, the source check for runs that counted the source again, time covered and chunks done, run time (start to finish by the clock, overlapping runs counted once, beside the searches' time added up and how much running them in parallel saved), and how
          many finished runs passed Validation.
        </p>
        <h3>A run</h3>
        <p>
          <strong>How the data is moving</strong> shows the run&apos;s diagram live: in <em>Plan the chunks</em>, Chunk, the app&apos;s mascot, stands for each state with its count
          (waving while chunks wait, munching a data chunk while they run, arms up when done, sheepish when they fail; at 800 px wide or more he also stands in for the status dot on each row of Run the searches), running chunks pulse, data moves along the arrows
          into the step that is working, the count check and each destination fill as they progress, and a bar under every step shows
          how far it has got, with events, events a minute, parallel searches at a time and time left beside the title. Click a step to open its
          detail (the Chunks, Validation, Activity or Results tab). Under the boxes, the <em>stage track</em> lists every stage this run really
          goes through, in order, with only the ones it uses: Restore from DDAA, Approval, Stream Route, Search the chunks, Validate (or Fill and
          check the cache; for Stream Replay, Collector and Run the Collectors instead of the search), Wait for Deliver, Deliver, Lake arrival check, Late recount, Notify and Clean up. Each says its state, and the ones that
          need a person say so. New run&apos;s preview and Welcome&apos;s example show the same track for the settings you chose.
        <p>
          The <strong>Flow</strong> tab (1.3.112) draws the run as pictures that share one clock. A run that is going shows now; a
          finished one plays back as a time-lapse with <em>Play</em>, <em>Pause</em>, a scrub bar and a replay length (20 seconds to real time).
          The <em>River of time</em> is a 3D scene: each chunk is a block as tall as the events it found, lit by its state; while a chunk
          searches, particles rise from it into Cribl Search and stream on to the destination, retries circle their chunk and a failure
          sparks red. Drag to turn it, scroll to zoom, point at a block for its numbers. Below it: <em>Search lanes</em> (each search on the
          lane it ran in, chunks still to come as faint bars), <em>Events per second</em>, <em>Events across the time range</em> (grey where no
          finished chunk covers it yet), <em>Event flow</em> (where every event went, as a Sankey) and <em>Architecture</em> (the run&apos;s path
          through Cribl). Each picture has a text label with its figures for screen readers, and the legend under the scene counts each state. With reduced motion on, the scene is still. The tab&apos;s code loads
          only when you open it.
        </p>
        <h3 id="page-viz">Visualizations</h3>
        <p>
          New run&apos;s preview, a run&apos;s <em>How the data is moving</em>, the Flow tab picture and Welcome&apos;s example each have a
          <em> Style</em> menu: Steps, <em>Metro map</em> (one track per parallel search, a train for each running chunk), <em>Particle
          Sankey</em> (bands as wide as the events on each path; dashed lines are destinations no events have reached yet), <em>Chunk
          calendar</em> (the time range as cells, darker for more events; red with a cross means failed, amber with a dashed outline means a
          retry) and <em>Conveyor</em> (a queue, the belt, and bins that fill as events are delivered). The 3D River is still offered on the
          Flow tab. The menu item <em>Visualizations</em> (<code>/viz</code>) picks a style for each panel and plays every style on the same
          made-up run. Choices are saved for you only, in the app&apos;s KV store. Hover anything for its numbers; with reduced motion on,
          nothing moves.
        </p>
         The chunk table lists the chunks top to bottom in the run&apos;s order
          (newest or oldest first), running ones in their place, with Chunk in each chunk&apos;s pose beside its status. Point at a segment of the timeline for a card
          with Chunk, its state and window. Run status shows Chunk cheering when every chunk is done and the totals match, and sheepish
          beside <em>Retry unfinished</em> when chunks failed. Chunk also waves on empty lists, Welcome, every step of the Tour and beside every page title, and is the
          avatar of Ask Chunker, munching while it works.
        </p>
        <h3 id="chunk-poses">Chunk&apos;s poses</h3>
        <p>
          Wherever Chunk stands beside a chunk or a run, the pose is its state. The same six poses appear in the chunk table, the
          timeline&apos;s hover card, the run diagram, the Paused notice and the Tour&apos;s <em>Meet Chunk</em> step:
        </p>
        <ChunkLegend />
        <p>
          Other icons: the clock button opens the time range picker; the copy icon beside a name (Delete, Run name) copies it, so
          you can paste it into the confirmation box; the circled <em>?</em> explains the field beside it; the pop-out button on a
          diagram opens it in its own window, which keeps updating and animating even with the app&apos;s tab in the background (1.3.124); its Style menu works there, and a run&apos;s window lists the chunks below the diagram with the same pills, Running and Waiting first while it runs (1.3.126); the pills over the chunk table (All chunks, Running, Failed, Waiting, Done, Hit the row limit, Retried, Differs from source) filter it, and you can turn on several at once to see the chunks in any of them (1.3.102; press a pill again to take it off, <em>All chunks</em> clears them). A running or paused run opens on Running and Waiting until you press a pill, and a finished one on all chunks (1.3.103); <em>Hide chunks</em> goes back to that. A running chunk&apos;s Events cell counts up as <em>N so far</em> where its search keeps its events (Search only, or tee on); with tee off it reads <em>about N so far</em>, the events Cribl&apos;s search workers have passed on, from the job&apos;s metrics (1.3.105); its Duration adds <em>about N%</em>, the time so far against how long this run&apos;s finished chunks of the same length took, shown once 3 have finished and in the search job dialog with a bar, or <em>longer than usual</em> past that (1.3.108; Cribl reports no percentage for a running search), which a query with limit, summarize or dedup before the export can overshoot; and{' '}
          <em>In use</em> on a dataset means a running or paused run is sending to it, so it can&apos;t be deleted yet.
        </p>
        <p>
          <strong>Run status</strong>, at the top, shows the whole run on one screen. Its first line says what is happening and what, if
          anything, you need to do, with the button for it: <em>Deliver</em> when the cache is complete, <em>Show the steps</em> when Stream
          needs a commit and deploy, <em>Resume</em> or <em>Retry unfinished</em>. Under it: <em>NEXT</em> says what the run does after that and
          whether it will need you; <em>Needs you</em> appears when something does and the first line doesn&apos;t already say so (an alert that
          didn&apos;t reach everyone, Lake missing events, late data, a failed DDAA restore, a run kept going by a browser tab); <em>You</em> says
          you can close the page when nothing needs you and the run is on Cribl; and <em>Handled</em> lists what the run sorted out by itself:
          retried and split chunks, restarted searches, slowing down when Cribl is busy, the throughput it settled on, Route checks, and counts
          and alerts it confirmed. Under it are the progress, events, time left and engine
          heartbeat, then one tile per stage: the steps the run has (Pick the data, Plan the chunks, Run the searches, Validate when it validates, Deliver, Notify), each with its diagram color on the left,
          then Stream for routed runs and the latest activity. A tile turns yellow when the run waits for you and red when a stage failed;
          click it for its detail. The header has Pause or Resume, Stop, Retry unfinished, Deliver (or Deliver N failed batches again; Send
          to Stream on older Lake cache runs) and Run again. Under Run status come the timeline (the whole range; select a segment to
          filter the chunks) and the tab you opened, so they are on screen without scrolling. The Stream routing card sits above them
          only while you need to commit and deploy. <em>How the data is moving</em>, the live diagram, is at the bottom.
        </p>
        <p>
          <strong>Slow steps show their progress.</strong> After the chunks, some steps take minutes: counting the source for every chunk
          (each count is a search over the chunk&apos;s window), Lake making the cache searchable, Stream staging events for a Lake
          Destination (files close after 5 minutes by default) and the alert (Cribl sends it at the next whole minute; email can take a
          few minutes more). The Validate, Deliver and Notify tiles, the diagram and the dialog show a bar and the time left: chunks counted
          and an estimate from the rate so far, the time so far against the usual few minutes (at most 15) and the next count, or a
          countdown. Time left in Run status uses it too. Tabs:
        </p>
        <ul>
          <li><strong>Chunks.</strong> Each chunk&apos;s window, status, attempts, events, sent and dropped, duration and search job. Filter with the pills above it (several at once; Running and Waiting while the run goes). While the run goes the table folds to a line of counts (<em>Show running</em>, <em>Show failed</em>, <em>Show chunks</em>), and once every chunk is done to one line. <em>Hide chunks</em> folds it on any run; one that ended with failed chunks opens with the table shown.</li>
          <li><strong>Results.</strong> Search what the run wrote, with example searches made for it.</li>
          <li><strong>Validation.</strong> One verdict for the run, the run-wide checks, and every chunk&apos;s own verdict with its evidence, <em>Details</em>, <em>Re-run</em>, <em>First and last events</em>, <em>Refresh counts from Cribl</em> and log download.</li>
          <li><strong>Activity.</strong> The run&apos;s log: launches, retries, splits, commands and errors.</li>
        </ul>
        <h3 id="page-arcade">Run Arcade (from a run)</h3>
        <p>
          <em>Play while it runs</em> (<em>Play</em> on a finished run) on a run&apos;s page opens the Run Arcade (1.3.125). Every game is fed
          by the run itself, read every few seconds: a chunk that really finishes, fails, is retried or is halved, and the events running
          chunks read so far (the same live numbers as the Chunks tab). The run&apos;s status (progress, chunks, events, failures, time left,
          what it does now) and its own <em>Pause run</em>, <em>Resume run</em>, <em>Re-run failed</em> and <em>Stop run</em> (each asks
          first) stay above the game. The games only watch: nothing you do in them changes the run. <em>Pause the game</em> stops the
          animation (it starts paused with reduced motion on).
        </p>
        <p>
          <strong>Arcade menu item (1.3.129).</strong> <em>Arcade</em> in the menu (<code>/arcade</code>) plays every game without a run.
          <em>Pretend run</em> plays a made-up run by itself: chunks start, read events, finish, fail and are retried, heavy ones are halved,
          Cribl throttles for a while, and the end waits for Lake to settle. Nothing runs in Cribl. Its <em>Pause</em>, <em>Resume</em>,
          <em>Re-run failed</em>, <em>Stop pretend run</em> and <em>New pretend run</em> act on the pretend run only, and 1×, 2× and 4× set
          its speed; it waits where it was while you are on other pages (for this visit). <em>One of your runs</em> lists your runs, running
          ones first, each opening its own arcade. On a run&apos;s arcade, <em>Feed the games with</em> picks <em>This run</em> or
          <em>Simulated data</em>: a pretend run with the run&apos;s name, range, chunk size and parallel searches (at most 200 chunks), which
          never touches the real run.
        </p>
        <ul>
          <li><strong>Chunkalicious</strong> (in the Arcade since 1.3.131; also the Welcome page&apos;s Easter egg): the Cribl Goat tosses the
            run&apos;s own chunks, each labelled with its chunk id and dataset, up to Chunk on his pipeline. Aim with the mouse or the arrow keys
            (A/D too): the dotted line and the reticle show where the toss lands, and the drift curves it. Toss with a click, Space or Enter
            while Chunk&apos;s mouth is open (the bar above him says OPEN or CLOSED; the reticle turns green when the toss will land). A catch is
            100 points; a chunk that has just finished in the run jumps the queue and comes golden (150), a failed one comes red (75). Three in
            a row bring 15 seconds of golden datasets (every catch 150). Every 2,000 points is a level, with Chunk&apos;s happy dance between
            (+200), and Chunk moves less predictably each level. A storm in the run blows the drift harder. A bonk on a closed mouth or a miss
            costs one of 5 lives; at none the game is over.</li>
          <li><strong>Chunk Breaker</strong> (1.3.130, rebuilt in 1.3.131): a breakout wall of the run&apos;s chunks, left to right and top to
            bottom in time order, with Chunk as the paddle: he carries a length of pipeline on his head, opens his mouth as the ball comes
            down and winces when one gets past. Gold bricks are finished chunks, glowing ones running, grey ones waiting and armoured ones
            failed (3 hits); a halved chunk splits into two bricks while you play. Move Chunk with the arrow keys, A/D or the pointer, and
            launch with Space, Enter or a click. Each level asks for a number of bricks; clearing it brings Chunk&apos;s happy dance and an
            extra ball (5 at most), and later levels are faster with tougher bricks. Catch the W (a wider pipe), M (multi-ball) and S (slow)
            power-ups; a chunk that really finishes in the run drops one. Hits in a row multiply the points up to ×5.</li>
          <li><strong>Chunkman</strong> (1.3.133): a maze chase between server racks. Chunk eats every event in the aisles while four bugs
            hunt him: Timeout heads straight for him, Throttle cuts him off, OOM follows where he was, Retry wanders until he comes near.
            Steer with the arrow keys or W A S D, or click or swipe. A golden chunk (the four in the corners) turns the bugs blue for a few
            seconds so Chunk can fix them (200, 400, 800, 1,600 in a row); fixed bugs fly back to the repair bay. The run plays along: a
            chunk that finishes drops a golden chunk with its id (150), a failed chunk makes a bug angry and faster for a while, and a storm
            speeds them all. The cable tunnels at the sides wrap around. Two mazes take turns; each level the bugs are faster and the golden
            chunks last less. 3 lives, an extra one every 10,000 points and for each maze cleared.</li>
          <li><strong>Chunkeroids</strong> (1.3.133): a rock shooter. Every rock is one of the run&apos;s chunks with its id: gold finished,
            glowing running, grey waiting, red failed (two hits). A hit splits a rock in two the way the app halves a chunk (c4 becomes c4a
            and c4b); the smallest break. Turn with the arrow keys or A/D, thrust with the up arrow or W, fire with Space, or point with the
            mouse, hold the left button to fire and the right one to thrust. Shift or H reroutes Chunk&apos;s pod to the quietest spot. A
            throttle saucer (429) crosses and fires. Smaller and finished rocks are worth more; each wave brings one more big rock.</li>
          <li><strong>Chunkaga</strong> (1.3.133): a formation shooter. The run&apos;s chunks fly in as winged blocks, in time order, hold a
            formation (the earliest on top) and dive at Chunk, firing error packets. Move with the mouse, the arrow keys or A/D and fire with
            Space or a click. A gold (finished) flyer can drop a P: PARALLEL, two shots at once for 12 seconds. Divers are worth double; a
            wave with no missed shot adds 1,000. Formations grow from 3 rows of 6 to 5 rows of 8, and a storm in the run sends more divers.</li>
          <li><strong>Replay challenge</strong>: one minute of questions about what this run did: its busiest, quietest and slowest chunks, the
            events moved, retries, chunks and where the events went. The answers come from the run, and since 1.3.132 the Arcade shows the
            run&apos;s summary and what it did under its status, so every answer is on the Arcade page itself: you never have to leave the game.</li>
        </ul>
        <p>
          Every game but the Replay challenge plays on an arcade screen of their own: score and best (the top of the game&apos;s table), level, lives
          or balls, a start card, sound (<em>M</em> or the speaker button mutes it) and <em>New game</em>. Every game has a <em>How to play</em>
          panel (what it is, the controls, the goal of each level and how it scores) and keeps a top-10 high-score table shared by everyone who
          uses Chunker. A score that makes the table asks for
          3 initials, filled from your name; <em>Skip</em> leaves it off. Scores from a pretend run say so.
        </p>
        <p>
          <em>Pop out</em> moves the whole arcade into its own window, which keeps going while the app&apos;s tab is in the background (1.3.124).
        </p>

        <h3 id="page-datasets">Datasets</h3>
        <p>
          Every Search dataset you can read, with its kind (Lakehouse, Cribl Lake, S3 and others). Open one for tabs: <em>Fields</em>
          (inferred from a sample, with coverage, distinct values, top values and what each field is good for), <em>Summarize</em>
          (build a <code>summarize</code>, preview it, or run it as a chunked run), <em>Search</em>, and <em>Dataset Intelligence</em>.
          Lake and S3 datasets offer <em>Migrate to Lakehouse</em>; datasets you created can be deleted. The <em>Partitions</em>
          column shows how each one is partitioned; sources coarser than an hour are marked <em>By day</em> and offer <em>Re-partition by hour</em>.
        </p>
        <p>On Datasets, Search jobs, the Cleanup tabs and the Stream map&apos;s Inventory, type in the filter box to show matching rows, use the pills to show one kind or status, and select a column header to sort by it (again to reverse).</p>
        <h3 id="page-search-jobs">Jobs and logs: Search jobs</h3>
        <p>
          The Search jobs tab of <em>Jobs and logs</em> (the menu item opens it; Logs is the other tab). <em>Started in this app</em> lists every search the app started: run chunks (the server-side engine&apos;s and your own),
          New run&apos;s estimates and searches from a Results tab, a dataset&apos;s Search tab or the job viewer. Cribl tags each with the
          app&apos;s id; the list reads the newest 600 jobs in your Search history plus the searches the app recorded. <em>All Search jobs I can
          see</em> lists every Search job you can see. Each row shows the status, query, where it was
          started, the owner, start time, duration and event count (<em>N of M (limit)</em> when the results limit cut it off). Open,
          cancel or delete a job, each after a confirmation. Before a search shows as running, the list checks it with Cribl. Cancel
          and Delete say whether the search really stopped; a running search is canceled before it is deleted, and one the app started
          on the server-side engine is canceled as the app.
        </p>
        <h3 id="export-results">Exporting results from Search history</h3>
        <p>
          A Search only run leaves one Search job per chunk. <em>Export results</em> on the run page lists every chunk&apos;s search
          (the server-side engine&apos;s jobs are owned by the app, so they show under All History in Cribl Search), with whether Cribl
          still has it and its count. On Search jobs, tick any searches you can see and choose <em>Export results of N</em>, or use a
          row&apos;s download icon; the job viewer has <em>Export results</em> beside <em>Open in Cribl Search</em>, and for a job that exported to a Lake or Lakehouse dataset, <em>Search the destination</em> searches that dataset over the job&apos;s time range (1.3.80). Download CSV or
          NDJSON (one JSON object per line, nested fields kept), one file with every search or one per search, as is, as a .zip or as a .tgz, optionally with <code>job_id</code>, <code>chunk_start</code>,
          <code>chunk_end</code> and <code>time_utc</code> columns. Each job keeps at most its Results limit (50,000 by default) and
          history deletes jobs after its TTL (7 days by default): the export says when a search kept fewer events than it matched,
          and lists expired ones. There is no row limit: the file is built in your browser a page at a time; a .zip holds up to 4 GB, so choose the plain file or .tgz for more.
        </p>
        <p>
          <em>Send to a destination…</em> in the same dialog opens New run with the picked searches as its source instead of
          downloading them. Choose any delivery but Search only: Direct to Stream, a Lake cache delivered to up to five
          destinations, or an export to a Lake or Lakehouse dataset. Each search becomes one chunk that reads its stored results with{' '}
          <code>dataset=&quot;$vt_results&quot; jobId=&quot;…&quot;</code>, so nothing is searched again. <code>$vt_results</code> ignores the
          time range, so these chunks never split or resize, and late recount is off. Only completed searches that history still keeps can be
          read, and Users and Editors see only searches they ran or that were shared with them.
        </p>
        <h3 id="page-stream-map">Stream map</h3>
        <p>
          What the app made in Stream (1.3.93), and cleanup that commits and deploys only the app&apos;s files. <em>Map</em>: pick a Worker
          Group to see its objects in five columns, <em>Sources and Collectors</em>, <em>Event Breakers</em>, <em>Routes (top to
          bottom)</em>, <em>Pipelines</em> and <em>Destinations</em>, with lines for what feeds what. The app&apos;s Collectors, Event Breaker
          rulesets, Routes, Output Routers and Cribl Lake Destinations (<code>chunker_*</code>) are in colour with a badge (<em>In use</em>,
          <em> Due for cleanup</em>, <em>Left over</em>, <em>Kept</em>, <em>Uncommitted</em>, <em>Edited in Stream</em>, <em>On hold</em>);
          everyone else&apos;s are greyed and can&apos;t be changed here. Select one for its details: file, what uses it, when and by which run it
          was last used, its cleanup rule and its config, with <em>Remove…</em>, <em>Select for cleanup</em> and <em>Keep</em>.{' '}
          <em>Inventory</em> lists every app object in every group, with filters (Due, Left over, In use, Edited in Stream), several at once
          with <em>Remove selected</em>, and <em>Export CSV</em>. <em>Removed</em> keeps a copy of each removed Collector, ruleset and
          Destination for 7 days with <em>Put back</em>, and the history of every cleanup.
        </p>
        <p>
          Removing opens a review: per group, each object, the file it lives in and the one commit and deploy. The app re-checks each object,
          deletes it, commits only <code>jobs.yml</code>, <code>breakers.yml</code>, <code>pipelines/route.yml</code> or{' '}
          <code>outputs.yml</code> as needed, and deploys that commit; other uncommitted work stays as it is. When one of those files has
          someone else&apos;s uncommitted change, or the group has commits not yet deployed, that group is <em>on hold</em> and nothing is
          written there. Anything an active run uses, and a ruleset a Source or Collector outside the app uses, is left.{' '}
          <em>Settings &gt; Stream cleanup</em> sets a rule per type (remove after 7 days unused, remove once no run uses it, or keep;
          by default since 1.3.111 Collectors go after 7 days unused and rulesets, Routes and Destinations are kept: one ruleset serves
          every run with the same settings, and runs remove their own Routes) and when rules act: when you press <em>Clean up what is
          due</em>, automatically every 10 minutes, or automatically in quiet hours (the default, 22:00 to 06:00 UTC). Each removal
          deploys the group, which restarts its Workers&apos; processes, so quiet hours keep that out of the busy day. Settings saved
          before 1.3.111 keep their values; Reset on the panel takes the new defaults.
          No rule removes an object that is kept or that someone changed in Stream since the app saved it.
        </p>
        <h3 id="page-cleanup">Cleanup</h3>
        <p>
          What the app may leave behind outside Stream, in tabs (its Stream objects are on the Stream map).
          <em> Lake datasets</em> lists the datasets the app created (behind Lake Destinations, export targets and{' '}
          <code>chunker_alerts</code>); the app never deletes them, and <em>Open in Datasets to delete</em> takes you to the
          dataset, where <em>Delete dataset</em> asks you to type its name. <em>Alert searches</em> lists the app&apos;s alert saved
          searches, <em>Other</em> the Cribl HTTP Sources runs turned on. The old Cache datasets page is the <em>Cache datasets</em> tab.
        </p>
        <h3>Cache datasets</h3>
        <p>
          The temporary Lake datasets made by Lake cache runs (<code>{CACHE_DATASET_PREFIX}&lt;run id&gt;</code>), and the ones the older
          Search Chunker app left behind (<code>SearchChunker_RunCache_&lt;run id&gt;</code>), with their run, when each was created, when
          Lake retention removes it, and a status: <em>In use</em>, <em>Waiting to send</em>, <em>Run stopped</em> (the run was stopped or
          failed before sending; retry it or delete the cache), <em>Kept</em>, <em>Orphaned</em> (no run owns it, it came from the older app,
          or the run sent its data but the cache it should have deleted is still there, with the reason) and <em>Deleting</em> (Cribl can
          take 24 hours or more). Delete one when you no longer need it; the app never deletes one on its own unless you left
          <em> delete after send</em> on.
        </p>
        <h3 id="page-settings">Settings</h3>
        <p><em>Easy or Expert mode</em> (yours only; see Easy and Expert mode below), then defaults for new runs, shared by everyone who uses the app, the approval thresholds for big runs, and the <em>Change log</em> of Usage Group changes made from the app, each with <em>Undo</em>. See Settings reference below.</p>
        <p id="reset-settings">Each panel has <em>Reset to defaults</em>: that panel&apos;s fields go back to the defaults in the form, and
          <em>Save</em> keeps them (Easy or Expert mode resets at once, for you only). <em>Factory defaults</em> at the bottom resets
          everything after you confirm: every setting for everyone using the app, including the ones the page doesn&apos;t show, and your
          own mode, minimized panels, diagram sizes and Welcome at start. Runs, schedules, templates, datasets and connections are
          kept, runs already started keep their own settings, and the Search history job limit read from Cribl stays.</p>

        <h2>Features in detail</h2>
        <h3 id="search-sharing">Search sharing</h3>
        <p>
          A workspace runs only so many searches at once, and a big run can hold every slot, so a colleague&apos;s search, a dashboard
          or a scheduled search waits behind it. While a run has chunks to start, the engine reads Search history every 2 minutes and
          counts the searches from outside this app that haven&apos;t finished. When at least one runs (<em>Slow down when this many
          other searches run</em>), the run starts half as many at once (at least one). When one waits in Cribl&apos;s queue, the run
          starts nothing new until it starts. Running chunks always finish, so nothing is lost or searched twice, and it is not
          <em>Pause</em>: the run stays running. It goes back to full speed after the other searches have been quiet for 5 minutes
          (<em>Back to full speed after quiet for</em>).
        </p>
        <p>
          <em>Settings &gt; Search sharing</em> chooses how: <em>Off</em>; <em>Advise</em> (the run page offers it, nothing changes by
          itself); <em>Ask first</em>, the default (anyone with the app open sees <em>Make room for other searches?</em> with a
          countdown; unless someone chooses <em>Not now</em> within 30 seconds, it applies, also when no one has the app open); or
          <em>Automatic</em>. <em>Not now</em> keeps the run at its own speed for an hour. On the run page, the banner says why,
          when Search history was last read, and offers <em>Apply now</em>, <em>Not now</em> and <em>Keep full speed</em> (back to its
          own speed for an hour, whatever else is searching). Runs lists the run as <em>Slowed</em> or <em>Paused for other searches</em>.
          With <em>Share fairly between this app&apos;s runs</em>, runs of this app that search at the same time each start an equal
          part of what Cribl allows the app. In New run, <em>Don&apos;t slow down for other searches</em> opts an urgent run out of
          all of it; it still keeps to what Cribl allows. Stream Replay runs no searches, so sharing doesn&apos;t apply. In preview,
          <em>Colleague&apos;s search</em> in the banner pretends someone else is searching (running or queued). A run set to
          <em>Manual</em> only gets the suggestion. Since 1.3.98 the app&apos;s own other runs no longer count as outside searches
          (Cribl&apos;s short Search history listing names the app only under <code>appOwner</code>).
        </p>
        <h3>Following a run</h3>
        <p>
          The timeline shows the whole time range as one strip. Each segment is a chunk (or, for big runs, a group of chunks
          shown in its worst state), so failures stand out. Select a segment to see just those chunks. <em>Time left</em> is
          estimated from the typical chunk duration and how many waves of searches remain. Failures are grouped by cause, and
          the tab title shows the percent done. While a run is going, <em>Retry failed now</em> puts only the chunks that
          already failed back in the queue; running chunks are left alone.
        </p>

        <h3 id="easy-expert">Easy and Expert mode</h3>
        <p>
          Every section of New run has its own <em>Easy | Expert</em> switch at its top right, remembered for you per section. Easy shows
          what most runs need; Expert adds every control. <em>All sections</em> at the top of New run sets every section at once;
          Settings → <em>Easy or Expert mode</em> holds the default (Easy unless you change it), lists the sections you set differently,
          and <em>Reset to defaults</em> puts them back. Easy never hides a choice: a value set in Expert that isn&apos;t the default is
          listed as <em>Kept from Expert</em>. Easy never hides a problem: an error about a field only Expert shows appears with
          <em> Fix in Expert</em>, which opens the section in Expert on that field. Both modes build the same run.
        </p>
        <ul>
          {SECTIONS.map((s) => <li key={s.id}><strong>{`${s.title}`}</strong>{` (${['Sources', 'Processing', 'Destinations'][s.step]}). Easy: ${s.easy} Expert adds: ${s.expert}`}</li>)}
        </ul>
        <p>
          In Chunks, Easy picks the recommended Balanced chunks, the searches at a time and the usual safeguards, and shows one line with
          what it chose and <em>How the app chose this</em>: each limit it checked, with <em>Set the size</em> on the one that decided.
          <em> Change the chunks (Expert mode)</em> opens the section in Expert (it ends with <em>Back to Easy mode</em>). A run copied with
          Run again, a template or a schedule keeps its own chunks in Easy too. Expert shows the same reasons under the estimate, in
          <em> How the app chose the recommended chunks</em>.
        </p>
        <h3>Recommended chunks</h3>
        <p>
          <em>Recommended chunks</em> is on for every new run. When you stop editing the query or time range, the app measures the
          data, then picks a chunk size.
        </p>
        <ul>
          <li><strong>Up to a day:</strong> one search counts every matching event and its size.</li>
          <li><strong>Longer ranges:</strong> the app samples six 10-minute windows spread across the range, three at a time, so a year
          of petabytes costs six small searches, not one huge one. From the samples it works out the event rate (events ÷ seconds
          sampled), the total (rate × range), how much busier the busiest sample was than the average, and how long Cribl took to
          search each second of data. When at least half the samples are empty, the data is sparse (a few bursts), and scaling the
          samples up would say nothing or far too much: the app counts the whole selected range instead, with the first and last
          event time, and sizes the chunks for the bursts. A note says what it counted. On an S3, Azure Blob, Google Cloud Storage or Amazon Security Lake dataset (or a Dataset view over one)
          the whole range is never counted, since that can take thousands of CPU seconds: the object listing decides. No objects in the range
          means no events; otherwise six new samples are taken only where the objects are. <em>Nothing in the time range matches</em>
          shows only when the whole range was checked.</li>
        </ul>
        <p>The chunk size is the largest common size (1 minute up to 7 days) that keeps every one of these true:</p>
        <ul>
          <li><strong>Rows:</strong> only when the row limit applies (Search only, Direct to Stream, and Lakehouse exports with tee on), a
          chunk holds at most half the row limit, even in the busiest period.</li>
          <li><strong>Retry size:</strong> the busiest chunk holds at most about 1,000,000 events, even when the results limit is far
          higher (up to 10,000,000), so a failed chunk never redoes a huge search.</li>
          <li><strong>Time:</strong> each search should take about 10 minutes, counting writing at about twice the cost of reading.</li>
          <li><strong>Timeout:</strong> each search stays under half of <em>Cancel a chunk after</em>.</li>
          <li><strong>Most events per request:</strong> for a Generic HTTP API source (a migration from Exabeam, Datadog, Elastic, Grafana
          and the other tools, or Any API) with <em>API limit per request</em> set, the busiest chunk holds at most half of it. The count
          goes through the same connection, so the API answers it the way it answers a chunk. A chunk that returns the full limit is
          marked cut off by the API and split where that can&apos;t copy anything twice. There&apos;s no time estimate for APIs, because a call&apos;s
          time follows what it returns. Splunk counts with <code>| stats count</code>; Splunk job-and-pages and Cortex XSIAM can&apos;t be
          counted up front, so the range is split into about 24 searches.</li>
          <li><strong>Partitions:</strong> a day-partitioned source reads the whole day anyway, so chunks grow to a day when nothing else stops them.</li>
          <li><strong>Count:</strong> the run stays under <em>Maximum chunks per run</em>. If no size fits, the app says how many runs to split
          the range into.</li>
        </ul>
        <p>
          With an estimate, three recommendations appear as tiles: <em>Safer</em> (smaller chunks, cheap retries, far from every
          limit), <em>Balanced</em> (the default) and <em>Faster</em> (fewer, larger chunks, still inside the results limit). Each says
          how many searches it makes, how long the run should take and how much a failed chunk redoes. Choosing a tile applies it
          and turns Recommended chunks on. A tile is left out when it would come out the same as Balanced or could not start.
        </p>
        <p>
          Below the recommendation, a table shows a few smaller and larger sizes. For each it gives the number of searches, the
          events in each, how long each search and the whole run should take, and an outcome: <em>Recommended</em>, <em>OK</em>,
          <em>Slower</em> (more, shorter searches), <em>Risky</em> (long searches, near the timeout or the row limit) or
          <em>Blocked</em> (too many chunks). The recommended row is purple. On a narrow window the table hides how long each search
          takes, then the events in each, then the whole run, so <em>Use</em> is never cut off. These are estimates from the samples; <em>Test query</em> gives a
          measured time. Change the size yourself and the recommendation turns off; <em>Use recommended chunks</em> turns it back
          on. Run again keeps the earlier run&apos;s sizing.
        </p>
        <p>
          The blue estimate box always describes the size that is selected now. When you pick another size it says <em>Your choice</em>
          with that size&apos;s outcome, then what each chunk holds against the row limit (including busy periods), how long each search
          and the whole run should take, and how it compares with the recommended size. It turns amber for a risky or slow size and red
          when the run could not start. <em>Use recommended</em> in the box switches back.
        </p>

        <h3 id="storage-objects">Stored objects</h3>
        <p>
          For Lake, S3 and other object-store datasets, the estimate also runs <code>.show objects(&quot;dataset&quot;)</code> over the
          range. It lists the stored files and their sizes without reading them, so it costs almost nothing. The estimate box then says
          how many objects and bytes (as stored, usually compressed) the range holds, and about how much stored data each chunk reads.
          When objects cover much more time than a chunk, it suggests slightly larger chunks, because neighbouring chunks would read
          the same objects. Lakehouse datasets don&apos;t list objects and are left out.
        </p>
        <p>
          For S3, Azure Blob, Google Cloud Storage and Amazon Security Lake datasets (and Dataset views over them), the listing also gives
          when the oldest and newest objects were written (<code>lastModified</code>). If the time range has no objects, the app lists the
          bucket over all time (about 2 minutes per million objects; nothing is read) and offers the range that has them, from a day
          before the oldest object to the hour after the newest; if the objects cover only part of a long range, it offers the narrower
          range. <em>Use this time range</em> sets it, and nothing changes until you choose it. This needs <em>Recommended chunks</em> on (the
          default). Cribl Lake is left out, because its objects are written when the data is exported to Lake, not when the events happened.
        </p>

        <h3 id="cost-approval">Cost preview and approval</h3>
        <p>
          The Summary shows what the run is expected to take: events, data read, the number of searches, total search time across all
          chunks, an estimate of the bytes sent to Stream (for Direct to Stream and Stream destinations: the data read plus about 64
          bytes per event and the extra fields, once per Stream copy), and how long from start to finish. Cribl bills Search by compute, so these are the figures that drive cost. When a run is over the
          thresholds in <em>Settings &gt; Approval for big runs</em> (1 TB read or 24 hours of searching by default), Start asks you to
          approve it by typing the run name. The run records who approved it, when and why, in its Activity and its report.
        </p>

        <h3 id="split-runs">Splitting a run that is too big</h3>
        <p>
          When the chunks are over <em>Maximum chunks per run</em>, New run offers <em>Start N runs back to back</em>. It creates that
          many runs, cut on chunk boundaries so together they cover exactly the range, named &quot;(part n of m)&quot;. Each part waits
          for the one before it to finish (whatever the outcome), then starts on its own. Lake parts each get their own cache dataset.
        </p>

        <h3 id="verify-counts">Verify counts against the source</h3>
        <p>
          An option in New run. After the chunks finish, and after the app&apos;s own count of the destination settles, it runs
          one count search per chunk (<code>&lt;your query&gt; | summarize n=count()</code> over that chunk&apos;s window), as many
          at a time as the run&apos;s chunks, and compares each with what the chunk delivered. For a Lake cache and a tagged
          export, that is the exact number of events with that chunk&apos;s attempt tag in the dataset. For Direct to Stream it
          is what the send reported, and for an untagged export what the export reported writing. The chunk table gets a
          Source column and a <em>Differs from source</em> filter, and the Validation tab says how many events are missing or
          extra. A Lake run is checked before you deliver, and a mismatch stops automatic delivery. Missing events can also be late
          data that arrived after a chunk ran; extra events usually mean a retried attempt was delivered twice.
        </p>

        <h3 id="late-data">Late data</h3>
        <p>
          Events can reach a dataset minutes or hours after their time. With <em>Recount late data after (minutes)</em> under Delivery
          and checks, the app counts every chunk&apos;s window again that long after the run ends (up to 7 days), with your browser closed,
          and compares it with the count when the chunk ran. The run page&apos;s <em>Late data</em> card lists each window that gained
          events and how many. It only reports: <em>New run for these windows</em> opens New run over them, which delivers every event in
          those windows again, not only the late ones, so New run warns about the duplicates first. Retrying the run clears the recount.
          When the range ends at or near now, New run warns that the last minutes may still be filling in and offers <em>End 5 minutes ago</em>.
        </p>

        <h3 id="staggered-starts">Several runs at once: back to back, staggered or parallel</h3>
        <p>
          Many runs starting together all launch their first searches at the same moment, which can fill Cribl Search&apos;s queue.
          You can choose how runs start:
        </p>
        <ul>
          <li><strong>Back to back</strong> (cascade): each run waits for the one before it to finish. Gentlest; takes longest.</li>
          <li><strong>Staggered</strong>: each run starts a set number of minutes after the one before.</li>
          <li><strong>All at once</strong>: every run starts now. Fastest, if Cribl Search has room for all their searches.</li>
        </ul>
        <p>
          New run shows a recommendation. It adds up the searches the new runs and the runs already going would run at once, and
          compares that with what Cribl Search allows now (your Usage Groups and dynamic concurrency; see Search capacity), or, when the
          app can&apos;t read that, Settings&apos; <em>Parallel searches at a time (maximum)</em>. For a single run, <em>When to start</em> offers Now, In N minutes, or After
          another run finishes. Schedules have <em>Spread start by up to</em>: each start moves by a stable 0 to N minutes, so schedules
          due at the same time don&apos;t launch together, and the time range each run covers stays the same. Whatever you choose,
          the engine still slows down on its own when Cribl throttles or its search queue is full. <em>Room to start now</em> says what
          running runs are set to use and how many searches are running right now; it updates every 15 seconds while How it runs is open,
          and <em>Refresh</em> reads it at once. The server-side engine starts every free slot in one step, as many as its calls a minute allow
          (45% of the workspace&apos;s app backend limit, 25 when it can&apos;t read it; see Search capacity).
        </p>

        <h3 id="search-capacity">Search capacity</h3>
        <p>
          <em>Parallel searches at a time</em> goes up to what Cribl Search allows, which New run reads when it opens and every 30 seconds
          (and <em>Change parallel searches</em> when you open it), for example: <em>Cribl Search allows 4 searches at a time now (set by
          dynamic concurrency on a 4-CPU Leader), and it can grow to 32 as load allows; 1 is running, so 3 are free.</em>
        </p>
        <ul>
          <li><strong>Dynamic concurrency</strong> (on by default in Cribl Search) moves the system&apos;s Overall limit with CPU and memory
            load, up to a ceiling that is a percentage of the Leader&apos;s CPUs: 800% of 32 CPUs is 256. The field goes up to that ceiling;
            above what Cribl allows now, the extra searches wait in Cribl&apos;s queue until the cap grows or others finish.</li>
          <li><strong>A percentage on a Usage Group limit</strong> is a share of that group&apos;s Overall limit when it has a number, else of
            the system&apos;s current cap; with dynamic concurrency off, of the Leader&apos;s CPUs. Fractions round up, at least 1.</li>
          <li><strong>The tightest limit wins</strong>, and <strong>free now</strong> is that limit minus everyone&apos;s running searches. While the app&apos;s own sizing searches run, <em>How it runs</em> says
            <em>Evaluating the source</em> and holds the warning (they take slots too), then reads what is free again when they finish.</li>
          <li>Settings&apos; <em>Parallel searches at a time (maximum)</em> is an app-wide limit on top (3 by default, up to 1,000; new
            runs start at 1). When the app can&apos;t read Cribl&apos;s limits, it allows up to 20, as before.</li>
          <li><strong>Always within Cribl&apos;s limit.</strong> Whatever a run is set to, the engine never starts more searches at once
            than Cribl Search allows the app now. New run records the limit it read, so the first searches keep to it too; a run from a
            schedule or Chunker reads it before its first search. It is read again every 30 minutes (every 5 while Cribl queues the
            run&apos;s searches), and the run log says when the limit holds the run below its own number.</li>
          <li>The server-side engine reads the workspace&apos;s limit on app backend calls (Settings &gt; Global &gt; App Platform &gt;
            Leader requests limit; 100 a minute on Cribl.Cloud, 50 by default elsewhere) and uses 45% of it each minute, so a UI kick and the
            minute&apos;s tick together stay under it (1.3.59; 25 when it can&apos;t be read, and for 10 minutes after Cribl answers 429).
            Starting a search is one call, so with 100 a run set to 30 starts about 25 in its first minute and the rest in the next
            (before 1.3.59: 7). One Search history call checks up to 50 running searches (1.3.58).</li>
          <li>A chunk&apos;s <em>Duration</em> is Cribl&apos;s own search time, not the time until the engine noticed it finished.</li>
        </ul>

        <h3 id="results-limit">Results limit and Usage Groups</h3>
        <p>
          Every chunk is one Cribl Search search, and a search keeps at most its Usage Group&apos;s <em>Results limit</em> of events
          (50,000 by default, up to 10,000,000). Runs execute as the app, so New run reads the Usage Groups, finds the app&apos;s group
          (<code>default</code> unless an admin moved it), caps it by the <code>system</code> group, and shows that limit under the chunk
          options. The row limit under <em>Limits</em> follows it until you change that yourself.
        </p>
        <p>
          Where the limit can cut events off (Search only, Direct to Stream, and Lakehouse exports with tee on), the app compares it with the
          busiest chunk at the selected size. Near or over the limit, it suggests a round limit with room to spare and offers:
        </p>
        <ul>
          <li><strong>Use for this run only:</strong> adds <code>set max_results_per_search=N;</code> to every chunk. Cribl lets only Search
          Admins raise a limit this way.</li>
          <li><strong>Raise Usage Group &quot;…&quot;:</strong> changes the Results limit of the app&apos;s group for every member. The
          confirmation names the group, its member count and the old and new limit. Nothing else in the group changes.</li>
          <li><strong>Raise the system limit:</strong> only when the new limit is above the system cap. That changes the cap for every search
          in the workspace, so the confirmation says so.</li>
        </ul>
        <p>
          Changing a Usage Group needs the Search Admin permission, and the app never changes one without your confirmation. When even
          10,000,000 is not enough for the busiest chunk, use smaller chunks.
        </p>

        <h3 id="event-tags">Event tags</h3>
        <p>
          <em>Add tags to every event</em> writes one array field (<code>ss_tags</code> by default) to every event the run sends or writes,
          for example <code>ss_tags=[&quot;ss_26120514&quot;, &quot;replay&quot;]</code>. The suggested tag <code>ss_{'{YYmmddHH}'}</code> becomes the
          hour the run started in UTC. Recommended tags describe the data and where it goes: the run ID, <code>src_&lt;dataset&gt;</code> for each
          dataset read, and <code>replay</code>, <code>backfill</code> or <code>migrated</code>. Type your own too, up to 20. Tokens
          <code>{'{YYmmddHH}'}</code>, <code>{'{YYYYmmddHH}'}</code>, <code>{'{YYYYmmdd}'}</code> and <code>{'{run}'}</code> are filled in when each run
          starts, so every scheduled run gets its own values. To find a run&apos;s events later:
          <code>| where tostring(ss_tags) contains &quot;ss_26120514&quot;</code>.
        </p>

        <h3 id="dataset-suffix">Date suffix on new datasets</h3>
        <p>
          When a run exports to a new Lake or Lakehouse dataset, <em>Add the date and hour to the new dataset&apos;s name</em> is on by
          default. The dataset is created as the name you typed plus <code>_YYYYmmddHH</code> in UTC, for the hour the run starts (for
          example <code>fw_backfill_2026120514</code>). The hint under the checkbox and the Start confirmation show the exact name. Each
          run, including each run a schedule starts, writes to its own dataset; Run again stamps the typed name afresh rather than adding
          a second suffix. Turn it off to create, or keep exporting into, exactly the name you typed. Existing datasets are never renamed.
        </p>

        <h3 id="query-tips">Query tips</h3>
        <p>
          Under the query, the app lists ways to make it faster or safer, worked out from its syntax and from the size scan. They follow
          Cribl&apos;s <em>Optimize Log Searches</em> guidance. Where a change is safe to make for you, the tip has an <em>Apply</em> button;
          tips whose fix can change which events match say <em>Apply (check results)</em>, so run <em>Test query</em> afterwards.
        </p>
        <ul>
          <li><strong>From the syntax:</strong> name the datasets (no wildcards); move <code>| where field == &quot;value&quot;</code> filters into
          the first line so Cribl can skip data while reading; use <code>has</code> rather than <code>contains</code> for whole words; put
          <code> lookup</code>, <code>join</code> and <code>sort</code> after the filters; combine <code>extend</code>s with commas; and warnings
          that <code>sort</code>, <code>limit</code>, averages and distinct counts work per chunk, not across the run.</li>
          <li><strong>Coordinator:</strong> a <code>send</code> after <code>sort</code>, <code>summarize</code>, <code>join</code>, <code>limit</code>,
            <code>dedup</code> or <code>top</code> can&apos;t run in parallel on the executors, because Cribl gathers every event on the coordinator
            first; and a large export or Lake cache run (over 10 million events, or a week or more without a scan) is reminded that every export goes
            through the coordinator, so Stream Replay (no search, for S3 and Lake) or Direct to Stream (the fastest search-based way) is the faster bulk path.</li>
          <li><strong>From the scan:</strong> nothing matched; events are large, so keep only the fields you need; reading is slow, so filter on
          partition fields; the data is bursty; and <code>send</code> is faster without tee for large replays.</li>
        </ul>

        <h3 id="ask-billy">Ask Chunker</h3>
        <p>
          <em>Ask Chunker</em> in New run opens a conversation with Chunker, the Cribl AI Copilot. Chunker is told what the app can do, the current
          query, datasets, time range, delivery and chunks, the size estimate and the query tips, so you can just describe the goal, for
          example &quot;replay last month of firewall denies to our SIEM without duplicates&quot;. Chunker can ask questions back.
          The drawer and the queries and code Chunker writes carry Cribl&apos;s AI gradient (teal to purple), so you can tell what the AI
          wrote from what the app shows.
        </p>
        <ul>
          <li><code>/query</code> followed by a description writes KQL with Chunker&apos;s KQL assistant. <em>Use this query</em> puts it in the query box.</li>
          <li><code>/optimize</code> rewrites the current query to read less data and explains each change.</li>
          <li><code>/explain</code> explains the query stage by stage.</li>
          <li><code>/plan</code> recommends the delivery (replay to Stream, collect then deliver once to one or more destinations, export to Lake or Lakehouse, or keep in Search),
          a chunk size and whether to keep results in Search history.</li>
          <li>The app asks Cribl&apos;s <code>cribl_copilot</code> agent first, then <code>open_investigator</code> and <code>search_agent</code>. If
          none answers, <em>Chunker couldn&apos;t answer</em> lists each agent with its HTTP status and error.</li>
        </ul>
        <p>
          When Chunker recommends settings, they appear as a card; <em>Apply these settings</em> changes only those fields in New run. Nothing
          starts until you choose Start run. Chunker needs Cribl AI turned on for your organization with its terms accepted (Settings &gt;
          Global &gt; AI Settings). Chunker can be wrong, so check its query with <em>Test query</em>. The conversation is not
          saved when you leave New run.
        </p>

        <h3>Several datasets in one run</h3>
        <p>
          Pick more than one dataset in New run and the query reads them together with
          {' '}<code>(dataset=&quot;a&quot; or dataset=&quot;b&quot;)</code>, which Cribl Search runs as one search. Every chunk then
          covers the same time window in all of them, so their events reach the same destination (a Worker Group, a Lake cache or an
          export dataset) in one run, with one set of chunks, retries and validation. The rest of the query (filters, <code>project</code>,
          extra fields) applies to all of them. Use <em>Test query</em> to check that events from each dataset look
          as you expect. <em>Fields</em> chooses exactly what the destination receives. Each row of
          <em>Fields to send</em> is one field the destination gets: type the name to send it as, and pick which field of each dataset fills
          it (or <em>Not sent</em>). Picking differently named fields combines them, so <code>src_ip</code> from one dataset and
          <code>source_ip</code> from another both arrive as <code>source_ip</code>; <em>Fields that look like the same thing</em> suggests such
          pairs. Add fields from the list underneath, filtered with <em>Show fields from</em>. The first field you add brings <code>_time</code> with it, first in the list, so events keep their original time; you can remove it. The footer shows how the query will end, for example
          <code>| extend source_ip=case(dataset==&quot;fw&quot;, src_ip, dataset==&quot;proxy&quot;, source_ip, dynamic(null)) | project _time, source_ip</code>.
          Every dataset needs at least one field. When the query summarizes or projects first, events no longer say which dataset they came from,
          so each row takes one field for every dataset.
        </p>

        <h3 id="schedules-in-detail">Scheduled runs</h3>
        <p>
          In New run, set up the run as usual, then choose <em>Schedule…</em>. Cribl checks for due schedules every minute, with no
          browser open, and starts each as an ordinary run you can follow, pause or stop in Runs.
        </p>
        <ul>
          <li><strong>Once:</strong> starts that exact run (its own time range) at the time you choose.</li>
          <li><strong>Repeat:</strong> every N hours, days or weeks, starts a run over the period that just ended. <em>Wait for late
          data</em> ends each run that many minutes before it starts. Each run begins exactly where the last one ended, so the
          destination gets every event once, with no gaps or overlaps.</li>
          <li>If Cribl misses starts (the app was off, or the schedule was turned off), it catches up one run a minute. Turning a
          schedule back on lets you catch up or skip the missed periods.</li>
          <li>If a start would fail (for example, the query no longer passes the checks), the app turns the schedule off and shows
          why on the Schedules page instead of starting a broken run.</li>
          <li><strong>Continue from the last good chunk:</strong> when a run ends without completing every chunk, the next run starts
          where its completed chunks stop, so the period it missed is searched again (at most 7 periods back, and never past
          <em>Maximum chunks per run</em>). Chunks after the first gap are searched again too, so their events can arrive twice. A Lake cache
          run that didn&apos;t complete is searched again in full, because its cache is delivered only at the end.</li>
          <li>Runs a repeat schedule starts can overlap if one takes longer than the period. Each run is independent, so this is
          safe, but they share Cribl Search capacity.</li>
        </ul>

        <p>
          To change a schedule, choose <em>Edit</em> on the Schedules page for its name, timing and alert, or <em>Edit run settings</em>
          to open it in New run, where <em>Update schedule…</em> saves the new settings into the same schedule. Editing keeps its history;
          the next start is the time in the form.
        </p>

        <h3 id="alerts">Alerts</h3>
        <p>
          <em>Post a short System Message at each stage</em> (on by default) puts one line in the Cribl notification bell when the run
          starts, goes on hold in Stream, has its cache ready to deliver, starts delivering, and finishes or fails, for example{' '}
          <code>&quot;fw replay&quot;: cache ready, 30,000 events. Choose Deliver in Chunker.</code> The app posts these itself, so they
          appear at once. Notifications to targets are one short line too.
          Under <em>Alerts</em> in New run (and in a schedule), tick any combination: <em>If it fails or finishes with errors</em>,{' '}
          <em>When it finishes with no errors</em>, <em>While it runs: a progress digest</em> and, for Lake cache runs, <em>When the cache is complete</em> (every chunk is in and the
          totals were checked, before anything is delivered). A progress digest lists the jobs finished since the last one (how many,
          the time they cover, their events, and how many of the run are done), every N jobs (25 by default) or N minutes (30 by
          default), whichever comes first, never closer than 5 minutes apart; New run estimates how many the run sends. A run routed to a
          Cribl Lake Destination sends its success alert after the Lake arrival check, with what it found; failures alert at once. A Lake cache run&apos;s success reads <em>When it is delivered to the
          destinations</em>, so ticking both gives two notifications: cache ready, then delivered. Nothing ticked means no alert. The Runs
          page shows a banner for finished runs that alerted until you dismiss it. Under <em>Notify</em>, also pick any of the
          notification targets set up in Cribl (System Messages, which is the Cribl notification bell; Webhook, Slack, PagerDuty, Amazon SNS,
          Email), the same ones Cribl Search alerts use. Email targets need recipients. Under <em>Test before the run</em>, <em>Send test email</em> sends one now and shows
          Cribl&apos;s error if it can&apos;t. <em>Send test message</em> puts a test message in System Messages now, and <em>Send test alert</em>
          sends a test through the same path as a run&apos;s alert to every picked target, within about 1 to 3 minutes. Each notification is
          a short summary written into the notification, with no Cribl template variables and no result table: one line, such as
          <code>Chunker: &quot;fw replay&quot; finished: 24 of 24 chunks.</code>, and for email a subject naming the run and its
          outcome plus a few lines (outcome, chunks, delivery, run id). Alerts go out only after the run ends (or when the cache is
          ready), never at the start; an email that seems early belongs to an earlier run or a test alert, and its subject says which.
          Email can take a few minutes more than other targets, and the run page counts down to when Cribl sends it. No target yet? Choose <em>New target…</em> to create a Slack, Webhook, PagerDuty, Amazon
          SNS or Email target without leaving the app. You review exactly what will be created before it is saved. Targets are shared
          across your Cribl org (Cribl Search alerts can use them too), creating one usually needs an admin role, and secrets such as
          webhook URLs and keys go straight to Cribl and are never saved in the app. The app never edits or deletes targets.
        </p>
        <p id="alert-limit">
          <strong>Alert limit.</strong> With targets picked, <em>Alert limit</em> sets how many alerts the run may send in any time frame:{' '}
          <em>At most this many alerts</em> (1 to 500) <em>In any</em> 15 minutes, 1 hour, 4 hours, 12 hours, 1 day or 7 days. The default is
          20 in any hour. Every alert counts: progress digests, cache ready, the restore alert, a Stream pause and Send alert. An alert over the
          limit isn&apos;t sent; the run&apos;s Activity says it was held back, the run page counts them, and the next alert that does go out
          says how many were held back since when. The finish alert still goes out over the limit unless you tick <em>The finish alert counts
          too</em>. New run warns when the progress digests alone could pass the limit. Change it any time, also while the run goes, from the
          run&apos;s … menu, <em>Alert limit…</em> (or <em>Change the limit</em> on the held-back notice); alerts already sent count toward the new
          limit. Schedules keep the limit of the run they were saved from.
        </p>
        <p>
          Cribl only sends notifications from scheduled saved searches, so the app does it this way: when the run finishes, it writes
          one alert event to the Lake dataset <code>chunker_alerts</code> (kept 30 days), then creates a saved search for that
          alert, <code>chunker_alert_&lt;alert&gt;</code>, scheduled once for the next whole minute (at least a minute
          away). It reads only that alert&apos;s event and notifies every picked target once, with the run name, status and chunk counts.
          Cribl sends it about 1 to 3 minutes after the run finishes, whether it completed, failed or ended with errors, plus the
          target&apos;s own delivery time. The app deletes each alert search about 30 minutes later; <em>Health</em> lists them under
          <em>Alert searches</em>, with <em>Delete</em>. Older runs that sent their alert to Stream still do. Cribl copies every notification to System Messages, so when you pick
          System Messages with other targets the app doesn&apos;t send it separately and the bell shows each alert once.
        </p>
        <p>
          <strong>No email?</strong> First check your Spam or Junk folder: spam filters often catch these automated messages. Mark one
          <em>Not spam</em> (or add a filter for <code>criblcloud.email</code>) so later ones reach your inbox. Then open Logs: &quot;Cribl sent the alert notification …&quot; means it left Cribl, and delivery happens outside
          your workspace. Use <em>Send test email</em>. The Cribl.Cloud <code>system_email</code> target sends from
          <code>do-not-reply@…criblcloud.email</code>, so check spam and allow that domain; it needs an Enterprise plan. Cribl answers OK to a <code>system_email</code> test even
          when email is turned off for the workspace (a known Cribl issue), so the app also looks in Cribl&apos;s log for &quot;Email target system_email is disabled&quot; and shows an
          error when it finds it; only Cribl Support can turn it back on. If nothing arrives, not even in spam, open a Cribl Support case with your organization ID, the address and the time.
        </p>
        <p>
          <strong>Send it again.</strong> <em>Send alert</em> in the Runs table, or <em>Send the alert again…</em> in a run&apos;s … menu, opens a dialog that sends a finished run&apos;s
          alert again, with its results as they are now (outcome, chunks, events and delivery), whatever the run alerts on. It starts with the run&apos;s alert targets:
          pick others, change the email recipients or create a <em>New target…</em>, and test first if you like. What you send to becomes the run&apos;s alert targets,
          and a run with none can get some here (<em>Send an alert…</em>) without turning on its automatic alerts. The app&apos;s
          engine sends it about 1 to 3 minutes later, and Activity says when Cribl sent it. On Logs, Cribl&apos;s &quot;Parsing of value expression failed. Interpreting as a
          string literal.&quot; (<code>func:clone</code>) shows as Info with a note: Cribl logs it every time it builds an email notification, and it is harmless. So does
          &quot;Error deleting notification&quot;, which Cribl logs for each saved notification when its notification service restarts, just before it sets them all up again.
        </p>
        <p>
          <strong>Checks.</strong> When a run starts, scheduled ones too, the app checks that each alert target still exists in Cribl (the built-in System Messages and <code>system_email</code> always do): a missing one is a warning in Activity, the
          alert still goes to the others, and with none left a System Message says so. A few minutes after an alert&apos;s send time it reads Cribl&apos;s notifications log, and
          Activity (and the flow diagram&apos;s Notify box) says <em>Cribl sent the alert notification to … at …</em>, that Cribl hadn&apos;t sent it 12 minutes later, or that Cribl reports the
          target turned off. Cribl doesn&apos;t report email delivery, so &quot;sent&quot; means it left Cribl. Each alert has its own one-time saved search, so deleting an old one can&apos;t stop later alerts.
        </p>

        <h3 id="safeguards">Duplicates, secrets and personal data</h3>
        <ul>
          <li><strong>Duplicates:</strong> for Direct to Stream, the Lake cache and exports, New run looks for earlier runs that
          delivered an overlapping time range to the same destination. Destinations don&apos;t remove duplicates, so Start waits until
          you confirm.</li>
          <li><strong>Secrets and personal data:</strong> extra fields, tags and send URLs are checked for things that look like keys,
          tokens, passwords, private keys, card numbers, email addresses and similar. They would be copied into every event, so Start
          waits until you confirm. The check is pattern based: a match is a reason to look, not proof.</li>
        </ul>

        <h3 id="report">Run report and chunk queries</h3>
        <p>
          <em>Show the query each chunk runs</em> (in New run, and in a run&apos;s menu) lists exactly what each chunk sends to Cribl Search
          and its time range. A run&apos;s menu also has <em>Download report</em>: a Markdown file with the settings, the outcome, counts,
          chunks that need attention, every chunk and the recent activity, ready to attach to a ticket.
        </p>

        <h3>Long searches</h3>
        <p>
          Each chunk's search runs in Cribl Search until it finishes. A server-side run keeps checking it every minute with no
          browser open, for as long as the run takes. A chunk is canceled only after <em>Cancel a chunk after</em> (60 minutes by
          default, up to 24 hours), which you can raise per run.
        </p>

        <h3>Delivery</h3>
        <ul>
          <li><strong>Direct to Stream.</strong> Each chunk ends with <code>| send</code> to the Worker Group you choose. Chunks are delivered as they finish. Pick a Worker Group from the list (the run can also route the events to chosen Destinations; see <em>Stream routing</em> below), or choose <strong>Custom URL</strong> and enter an IP or DNS name with port
            (for example <code>https://10.0.0.5:10200</code>) for an on-prem or hybrid Stream group. Cribl Search POSTs NDJSON with no auth
            header, so the URL must be a Cribl HTTP Source or HTTP/Raw HTTP Source, not Splunk HEC directly; to reach Splunk, route that
            Stream group to a Splunk HEC Destination. Custom URLs need the Search Admin role and an address Cribl Search can reach.</li>
          <li>
            <strong>Cribl Lake cache.</strong> Each chunk is tagged and saved to a temporary dataset (<code>{CACHE_DATASET_PREFIX}&lt;run id&gt;</code>).
            The app counts the cache until the totals settle, then waits for you to choose <em>Deliver</em> (unless <em>Deliver
            automatically when the cache is complete</em> is on). While it waits, the run page asks <em>The cache is complete: deliver it
            now?</em>, with what goes where; <em>Not yet</em> keeps it waiting. Tick the <em>When the cache is complete</em> alert to hear
            about it. Only the latest
            successful attempt of each chunk is counted and delivered, so retried and split chunks are never delivered twice, and the
            tag fields are removed first.
            <br />
            <strong>Destinations.</strong> Add up to five, in any mix: Stream groups or custom URLs, Lake datasets and Lakehouse
            datasets, new or existing. A new Lakehouse dataset can go on an existing engine or on a new one: the run asks for a new
            engine as soon as it starts, so it provisions while the chunks run, and only that destination waits for it to be Ready
            (engines are billed by size until you delete them). The source is searched once; every destination is fed from the cache in batches of up to
            24 chunks or about 5 million events, the run&apos;s chunks-at-a-time searches at once, so no single search carries the
            whole cache through the Search coordinator. The run page lists each destination with its batches, events and errors. A
            failed batch is not retried on its own, since it may have delivered part of its events: <em>Deliver again</em> reruns
            only the failed batches. Tagged Lake and Lakehouse destinations get a new <code>sc_try</code> per attempt, and the
            Destinations table shows a query that leaves out attempts that failed part-way. The cache is deleted, if you left that
            option on, only once every destination has its data.
          </li>
          <li>
            <strong>Export to a Lake or Search dataset.</strong> Each chunk writes its events with <code>export to lake</code> or{' '}
            <code>export to search</code> into a dataset you keep. With tags on, the app counts every chunk exactly afterwards and
            reports events left behind by retried attempts, with a query that excludes them. Needs the Search Admin or Editor role.
          </li>
          <li><strong>Search only.</strong> Results stay in Cribl Search history.</li>
        </ul>
        <p>
          <strong>Keep the results in Cribl Search history (tee=true)</strong> is on by default for exports, the Lake cache and
          sends. Each chunk&apos;s search job then holds the events it wrote, not just write statistics. A Lakehouse export with
          tee on is capped at the &quot;max results per search&quot; limit, so the app turns tee off by itself when chunks are larger than
          half that limit, and says so. A Lake export with tee on still writes every event; only the job keeps fewer, so its count
          can show as a minimum (≥). New Lake
          datasets are created as dataset type v2 unless you choose v1; v2 needs an Enterprise license with Search v2 turned on.
          Wherever the app creates a Lake dataset (Export to Lake, a Lake destination of a Lake cache run, a Lake dataset written
          through Stream), its format is JSON unless you choose Parquet (the Re-partition by hour goal picks Parquet). Lake Partitions aren&apos;t
          offered: they are cardinality settings that belong with the Stream Workers that write the data. An existing dataset keeps its own format. For S3, Azure Blob or Google Cloud Storage reached through a
          Stream Destination (federated), the format (JSON, Raw or Parquet) belongs to that Destination and the app never changes it:
          Route to Destinations shows what each picked one writes, and <em>Format that lands in object storage</em> says which to change
          in Stream (Data &gt; Destinations &gt; General Settings &gt; Data format) when it differs from the one you choose.
          The app won&apos;t create a Lake dataset whose name is still being deleted, or that differs from an existing one only in
          letter case.
        </p>

        <h3 id="stream-replay-collector">Stream Replay: a Collector in Stream, chunk by chunk</h3>
        <p>
          Start from the <em>Stream Replay</em> goal. Nothing is searched: each chunk is one run of a Collector in a Cribl Stream Worker
          Group over the chunk&apos;s own window, and the group sends what it collects on. In <em>Sources</em>, pick the Worker Group and
          where the Collector reads:
        </p>
        <ul>
          <li><strong>A saved Collector.</strong> Any Collector already saved in the group: S3, Cribl Lake, Azure Blob, Google Cloud
            Storage, REST and so on. It keeps its own sign-in in Stream; the app only sets each run&apos;s time range (and, if you choose, the
            run&apos;s Event Breaker rulesets), and never changes the saved Collector. Use this for access keys or any setting the app doesn&apos;t offer.</li>
          <li><strong>Create Collector</strong> (1.3.113), beside the saved Collectors, on the Stream map and through Ask Chunker, saves one
            to reuse: name it and Chunker saves <code>chunker_</code> and your name, marked Keep, so no cleanup rule removes it. Start from
            <em>a Cribl Search S3 provider</em> (Chunker copies only its region and how it signs in: the Workers&apos; own AWS role, or the role
            it assumes with its External ID; take the bucket, path and region from one of the provider&apos;s datasets or type them),
            <em>an S3 bucket</em> or <em>a Cribl Lake dataset</em>. A provider that signs in with access keys can&apos;t be copied: save that
            Collector in Stream with the keys or a secret. The dialog lists what Create does; it saves the Collector (and the app&apos;s
            ruleset when one is being made), commits only those files and deploys the group, and holds, saving nothing, when someone
            else&apos;s change is in those files or the group has commits not deployed. With an S3 or Lake source already filled in,
            <em>Save as a named Collector to reuse</em> opens it with those settings.</li>
          <li><strong>A Cribl Lake dataset.</strong> The app saves a Cribl Lake Collector for it. No credentials are needed.</li>
          <li><strong>An S3 bucket.</strong> Bucket, optional path, region and a role to assume. The Collector signs in with the
            Workers&apos; own IAM role, and assumes the role you give on top of it. The app never takes access keys. A path with time
            tokens, such as <code>/fw/{'${_time:%Y}'}/{'${_time:%m}'}/{'${_time:%d}'}/</code>, makes each chunk list only its own
            folders, which makes long replays much faster. Give the External ID too when the role&apos;s trust policy requires one.</li>
          <li><strong>A Cribl Search dataset.</strong> An S3 dataset already set up in Cribl Search. The app copies its bucket, path,
            region and its provider&apos;s role and External ID into an S3 Collector; access keys are never copied (Cribl hides them
            anyway). Everything copied stays editable. When the dataset reads several locations, pick one. Search&apos;s Datatypes and
            DDSS layout don&apos;t carry over: Stream breaks events with the group&apos;s own Event Breakers.</li>
        </ul>
        <h4 id="collector-setup-guide">The Collector setup guide</h4>
        <p>
          Under the source, <em>Collector setup</em> checks what the Collector needs, read-only, and says what to do in Stream or AWS:
        </p>
        <ul>
          <li><strong>Worker Group.</strong> Provisioned, with Workers connected. An Azure-based group has no AWS identity, so it can&apos;t
            sign in to S3 with a role: save a Collector with keys in Stream, or pick an AWS-based group. A hybrid group signs in with its
            hosts&apos; own AWS identity.</li>
          <li><strong>Collector.</strong> When nothing is set up in Stream (no saved Collectors), choose a Lake dataset, an S3 bucket or a
            Search dataset and the app saves one at Start, or create one in Stream (Data &gt; Sources &gt; Collectors), commit and deploy
            it, and choose Reload.</li>
          <li><strong>Who signs in to AWS.</strong> The Collector runs as the Worker Group&apos;s AWS principal, which is not the one Cribl
            Search uses (<code>search-exec-&lt;workspace&gt;</code>). So a bucket Search reads isn&apos;t automatically readable by the
            Workers. The guide works out the group&apos;s ARN from the workspace; confirm it in Cribl.Cloud under Access &gt; Trust and
            correct it in the field if it differs (kept in this browser only).</li>
          <li><strong>Trust.</strong> With a role to assume: the trust policy statement to add to the role, beside the one for Cribl
            Search, with the External ID.</li>
          <li><strong>Permissions.</strong> <code>s3:ListBucket</code> on the bucket and <code>s3:GetObject</code> on the prefix, for the
            role; with no role, a bucket policy for the Workers&apos; principal. A bucket encrypted with a customer-managed KMS key also
            needs <code>kms:Decrypt</code>.</li>
          <li><strong>Check access.</strong> Runs by itself once the source is set (1.3.119), and again every minute while AWS refuses;
            the steps it settles show <em>Checking…</em> meanwhile and are marked done once it lists the files. Easy has no buttons;
            Expert adds <em>Check again</em>. A list-only Collector run over the first chunk: it finds files and collects nothing, and
            nothing is saved, committed or deployed. It reports the files found, or the AWS error with what to change. When AWS refuses
            the role, its error names the Workers&apos; role, and the guide uses that ARN in the trust statement.</li>
          <li><strong>Commit and deploy.</strong> For a Collector the app saves, whether the group has someone else&apos;s changes that would
            stop Start.</li>
        </ul>
        <p>Each policy has Copy. A chunk that fails with an AWS error (AssumeRole, AccessDenied, a wrong region, a missing bucket, KMS) says
          what to change too.</p>
        <p>
          <strong>Event breaking and counts.</strong> A v1 Search dataset names the Event Breaker rulesets it uses (most use
          <code>Cribl Search</code>); the app sets the ones the Worker Group also has on the Collector and names the rest, for which
          Stream&apos;s defaults apply. Stream and Search don&apos;t always break the same files into the same number of events: on a live
          Cribl Lake dataset, a Collector delivered about 2.4% fewer events than Cribl Search counted over the same hour, while two
          adjacent chunks added up exactly to one longer run, so the chunking loses nothing. Before a long replay, run a short one and
          compare its count with Search&apos;s.
        </p>
        <p>
          <strong>Event breaking.</strong> The Collector cuts each file into events with the Event Breaker rulesets on it. With none,
          Stream cuts on new lines and splits anything over 51,200 bytes. For an S3 bucket or a Search dataset, pick the group&apos;s
          rulesets under <em>Event breaking</em> (each shows its rules; Stream tries them in the order picked). AWS CloudTrail files are one
          JSON object whose <code>Records</code> array holds the events: when the path, the dataset name or a Search Datatype says
          CloudTrail, the app suggests <code>AWS Ruleset</code>, whose JSON Array rule on <code>Records</code> makes one event per record
          (its condition needs <code>CloudTrail</code> in the file&apos;s path, which AWS&apos;s own layout has). That rule cuts any record over
          51,200 bytes, and Cribl&apos;s own rulesets can&apos;t be edited, so the app says so once it is picked (1.3.110). A JSON Array rule
          applies its limit to each record, and no record is bigger than its file, so the app&apos;s own ruleset allows
          134,217,728 bytes (Stream&apos;s highest) per record: no record is ever cut. Choose <em>Let the app make it</em>, or copy the
          ruleset in Stream, set the rule&apos;s Max event bytes to 134,217,728 and pick the copy. For a saved Collector it shows
          its rulesets. <strong>The app chooses the ruleset itself</strong> (1.3.118, Easy and Expert), so nobody needs to know
          Stream&apos;s limits up front: from the names (CloudTrail, when nothing in use splits its records or what is in use cuts them
          below 134,217,728 bytes), or else from a sample it checks by itself, once per source. Whole arrays of records get a JSON
          Array ruleset on that field, with the time field it finds; events cut at the size limit get <code>chunker_lines_large</code>,
          one event per line up to 134,217,728 bytes each. A notice says what it chose and why, with <em>Don&apos;t make it</em>,
          which it remembers. It prefers the group&apos;s own ruleset for the data (Cribl&apos;s AWS Ruleset for CloudTrail); Cribl&apos;s
          rulesets can&apos;t be edited and the app never edits anyone else&apos;s, so when that ruleset cuts events below 134,217,728
          bytes it saves a copy, <code>chunker_&lt;name&gt;_large</code>, with every rule at 134,217,728 bytes, and a rule whose
          condition misses the files applies to every file. Expert adds <em>Copy a ruleset with Stream&apos;s highest limit</em>, with
          <em>Every file</em> per rule; <em>Test with the new ruleset</em> saves and deploys it so a sample can use it. Only
          <code>breakers.yml</code> is committed. On the Stream map, a ruleset only a running Replay uses with a saved Collector is a
          dashed line from that Collector. A run from a saved Collector can break events differently for that run only (1.3.118): pick other
          rulesets, or let the app make its own JSON Array ruleset (CloudTrail: <code>chunker_json_array_records_eventtime</code>,
          134,217,728 bytes per record). Only the run&apos;s copy of the Collector names them; the saved Collector is never changed.
          For the app&apos;s own ruleset, Start saves it, commits only <code>breakers.yml</code> and deploys the group. <em>Check a sample</em> (in Easy, <em>Test events</em>, 1.3.123; it lists up to 50 of the events as the Collector breaks them) runs the Collector in Preview, as
          Stream&apos;s Run &gt; Preview does: nothing is sent. Stream starts a Preview job paused, so the app starts a capture, resumes
          the job, keeps up to 200 events for at most 20 seconds and stops once the job has ended. <em>Sample window</em> picks the first
          chunk, the last 24 hours, 7 or 30 days, or all time. It says how many came back, flags events Stream cut at the size limit
          (<code>__truncatedBytes</code>) and events that still hold a whole array of records. An empty sample says why, from the job&apos;s
          own report: Stream&apos;s error and what to change (an AWS role the Workers can&apos;t assume, though Cribl Search can), no files in
          the window, events read but all outside the window (their own time wasn&apos;t read), or files read but no events yet. A Cribl Lake
          Collector that names no ruleset runs with Cribl&apos;s own <code>Cribl</code> ruleset, which reads each event&apos;s <code>_raw</code> and{' '}
          <code>_time</code> from Lake&apos;s files (1.3.95); without it every event got the time it was read and the run&apos;s window dropped them all. The <em>Debug log</em> lists each call and Stream&apos;s answer (secrets and
          External IDs hidden), with Copy. For records in an array, choose <em>One event per record</em> (split at ingest) or{' '}
          <em>Keep each file whole</em> (Cribl&apos;s default breaking) to compare the two in Lake or Lakehouse; kept whole, the panel gives
          the Search query that unrolls it with <code>mv-expand</code>, and Stream&apos;s default rule cuts events at 51,200 bytes. For a custom split, <em>Make a JSON Array ruleset</em> has the app make one of its own
          (<code>chunker_json_array_&lt;field&gt;</code>: each item of the array you name becomes one event, its time from the field you
          name, for every file the Collector reads); the sample then says how many events it would make. The sample runs without that ruleset, since Workers only run deployed rulesets, and says
          when what it got is what the ruleset fixes: the array still whole, records cut at 51,200 bytes, or every event dropped
          because each got the time it was read (1.3.115). <em>Test with the new ruleset</em>, after you confirm, saves only that
          ruleset, commits only <code>breakers.yml</code>, deploys, waits for every Worker and checks the sample with it; then keep it
          (Start uses it as it is) or <em>Remove</em> it, which commits and deploys <code>breakers.yml</code> again. Someone else&apos;s change
          in <code>breakers.yml</code>, or undeployed commits, hold it with nothing written. <em>Ignore event time</em> ends the sample
          window an hour from now, so events stamped with the time they were read come through, and says how many got it. Other rulesets of anyone&apos;s
          are never changed; for other kinds, add one in Stream under Processing &gt; Knowledge &gt; Event Breaker Rules, commit and
          deploy, then pick it.
        </p>
        <p>
          In <em>Destinations</em>, choose <em>Straight to a Destination</em> (any Destination in the group: Cribl Lake, Lakehouse, a SIEM,
          S3; through passthru or a Pipeline you pick; the group&apos;s Routes are left as they are) or <em>Through the group&apos;s
          Routes</em>, which decide, like any other data in that group.
        </p>
        <p>
          Or land the replay in one dataset (1.3.116), an existing one or a new one made at Start. <em>Into a Lakehouse dataset</em>:
          each Collector run adds <code>dataset</code> and <code>datatype</code> to its events (in the run&apos;s own copy of the
          Collector; nothing saved in Stream changes and nothing is committed), so Lakehouse puts them in that dataset without its
          Dataset rules, which every ingest on the workspace shares and the app never changes. They go through the group&apos;s Cribl
          Search Destination. Lakehouse gives events older than a dataset&apos;s expected time range the time they arrive (the real
          one kept in <code>_original_time</code>), so a new dataset expects events as old as the replay, and an existing one that is
          too narrow gets a warning and <em>Widen … at Start</em>, which changes only its expected earliest time. <em>Into a Cribl Lake
          dataset</em>: the app creates the dataset (retention, JSON or Parquet) with the datatype Search reads it with, and its own{' '}
          <code>chunker_lake_&lt;dataset&gt;</code> Destination unless one already writes there; it commits and deploys only{' '}
          <code>outputs.yml</code> (and <code>jobs.yml</code> when it saves the Collector), with the same hold rules. The{' '}
          <em>Datatype</em> is detected from the sample check&apos;s events, then the source&apos;s names, then the source
          dataset&apos;s own, then <code>generic_ndjson</code> or <code>cribl_lake_parquet</code>; with nothing to go on, Auto-Datatyping
          decides. Change it if you know better. A new dataset&apos;s name ends with <code>_YYYYmmddHH</code> (1.3.123; UTC, the hour
          the run starts), as new export datasets do, so each run lands in its own dataset; untick <em>Add the date and hour</em> for
          the exact name. The app&apos;s own Lake Destination follows the new name.
        </p>
        <p id="try-first">
          <strong>Try a short window first</strong> (1.3.116), under the Destination: on by default when the replay lands in a
          dataset. The run sends one short window before the rest (the first chunk, 15 minutes, 1 hour, or a number of minutes up to
          one chunk), taken from the end the run starts at; it is part of the run, so nothing is sent twice. When its Collector run
          ends, one small search counts where the events landed, again every 30 seconds until two counts agree (Lakehouse: at most 5
          minutes; Lake: after about 5 minutes for Stream to write its files, then at most 15): in the dataset with their own time,
          re-timed by Lakehouse (<code>_original_time</code>), stamped with the time they were read, or in <code>main</code> with{' '}
          <code>_dataset_reason</code>. An existing dataset is counted first. Then the run pauses, and its page shows what was sent,
          where it landed, a few events and the searches to check it yourself, with <em>Continue the run</em>, <em>Check again</em>{' '}
          and <em>Stop the run</em>. To any other Destination it reports what the Collector sent and pauses.
        </p>
        <p>
          <strong>Commit and deploy.</strong> For a Lake dataset or an S3 bucket, at Start the app saves its own Collector
          (<code>chunker_lake_&lt;dataset&gt;</code> or <code>chunker_s3_&lt;bucket_path&gt;</code>; a later run for the
          same data and rulesets reuses it with nothing to write; other rulesets mean another Collector, so a run already using one is
          never changed), and its ruleset when it makes one, then commits only those files (<code>jobs.yml</code>, and
          <code>breakers.yml</code> for the ruleset) and deploys the group, and waits until the group runs that version and every Worker is healthy on it (1.3.110) before the first
          chunk. Anything else uncommitted in the group (a colleague&apos;s Pipeline, a lookup) stays exactly as it was. This is the one
          place the app commits and deploys by itself, because you chose it in New run. Cribl commits whole files and deploys whole
          versions, so when someone else has uncommitted changes in one of those two files, or changes committed but not deployed that
          the deploy would make live too, the run writes nothing and waits <em>on hold</em> (the run page and Runs say why), checks
          again every 30 seconds, and carries on by itself once they are committed or deployed in Stream. Stop gives up. A saved
          Collector needs no commit or deploy. The Collector and ruleset stay in the group for later runs.
        </p>
        <p>
          <strong>While it runs.</strong> The run page lists each chunk&apos;s Collector job and what it collected and sent. When the group
          is at its limit of Collector jobs, the run waits and tries again. A chunk whose Collector failed after sending some events is
          not re-run, because it would send them twice; one that failed before sending anything is retried. Stop cancels the running
          Collector jobs in Stream. Stream Replay isn&apos;t sized before it runs: there is no search to count with, and each Collector
          run reports what it read.
        </p>
        <p id="replay-live">
          <strong>Seeing it work</strong> (1.3.123). A running chunk&apos;s row shows what Stream reports for its Collector job, every few
          seconds: events so far, files found and tasks done. Until a chunk finishes, the run says which step it is on instead of
          only <em>Estimating…</em>: setting up Stream (saving the app&apos;s files, committing and deploying them), waiting for the
          Workers to run the new version, on hold, or first chunks running. The set-up and the server-side engine&apos;s one-minute steps
          are why the first chunk can take about three minutes. Click a Collector job id to open it: its files, tasks, events, bytes
          and events outside the chunk&apos;s time (live while it runs), Stream&apos;s task errors, <em>Live capture</em> (up to 50 of the
          events the job reads in the next 10 seconds, as they come out of the Collector; it changes nothing and sends nothing) and,
          when the run lands in a Lake or Lakehouse dataset, <em>Search &lt;dataset&gt;</em> over the chunk&apos;s window. The run&apos;s
          Results tab searches that dataset too. Events sent to a plain Destination can be searched only through a Search dataset over
          the same place.
        </p>
        <StreamReplayDiagram collector />

        <h3 id="stream-replay">Stream capacity: will it fit, and slowing down when Stream backs up</h3>
        <p>
          A big replay through a Worker Group shares its Workers with the live data already flowing there. For <em>Stream Replay</em>{' '}
          and <em>Send to Stream</em> (or Direct to Stream), the Destinations step shows a <em>Stream capacity</em> card for
          the group. It changes nothing in Stream; it reads:
        </p>
        <ul>
          <li><strong>The group&apos;s size.</strong> Its connected Workers and Worker Processes, ARM or x86, and whether it is Cribl-managed.
            A Cribl-managed group is sized by ingest: its size runs from about 12 MB/s (1 TB a day) to 180 MB/s, so the
            replay counts once, against ingest. For a hybrid group, Cribl&apos;s rule of thumb is that a Worker Process handles
            about 480 GB a day in and out on ARM and 200 on x86, so the replay counts once in and once per Destination.</li>
          <li><strong>Its load.</strong> The bytes in and out over the last 15 minutes.</li>
          <li><strong>This replay.</strong> What Stream will receive (the size estimate) over the run&apos;s expected time, once for the
            Source and, for a hybrid group, once for each Destination it routes to. When a managed group is tight, the card
            names the size that would fit.</li>
        </ul>
        <p>
          It then says <em>Fits</em> (green), <em>Tight</em> (above 70% with the replay on top: live data may slow) or <em>Stream is the
          bottleneck</em> (above 100%). For the last two it offers <em>Use N at a time</em>, the parallel searches that keep the group under
          70%. For more room without slowing the replay, give the group a bigger size, or add a Worker Group just for the replay, in Cribl
          Stream under Worker Groups, or, for a Stream Replay, use <em>Scale up for this run</em> (below).
        </p>
        <h4 id="group-slots">Collector task slots and Scale up for this run (1.3.127)</h4>
        <p>
          Stream runs a Collector job as tasks, one per file. A Worker Group runs at most 2 tasks per Worker Process at once, and one job
          may use at most half of them (the group&apos;s job limits, under Worker Group Settings &gt; Limits &gt; Jobs; the app reads them).
          So one Collector run at a time can never fill a group. With 6 Worker Processes there are 12 task slots, at most 6 per run, and 2
          runs at a time fill them. The <em>Collector task slots</em> card, in New run and on the run page, shows the slots, how many are
          busy now, and how many runs at a time fill them, with <em>Use N at a time</em>. <em>Compare sizes</em> lists every
          Cribl-managed size (6 MB/s with 3 Worker Processes up to 180 MB/s with 186) with its slots and the speed-up against today&apos;s
          size; on the run page, once the run has moved data, it adds a best-case time left at each size.
        </p>
        <p>
          <strong>Scale up for this run</strong> (Stream Replay, Cribl-managed groups, off by default) picks a bigger size and a safety
          limit (12 hours by default). Before the first chunk the app changes the group&apos;s size and waits until the new Workers are
          healthy, on the group&apos;s config version and steady for a minute. After 20 minutes it starts anyway and says so, and
          <em> Start now</em> on the run page skips the wait. By default it then runs enough Collector runs at a time to fill the new slots.
          When the run ends (finished, failed or stopped), or at the safety limit, it puts the original size back, unless someone changed
          the size meanwhile: then it leaves their size and says so. <em>Put size back</em> does it at once. Cribl.Cloud bills the bigger
          size while it is set. On demo, 12 MB/s to 24 MB/s added a Worker about 4 minutes after the change; it left about 5.5 minutes
          after the size was put back.
        </p>
        <p>
          <strong>Slow down when Stream backs up</strong> (on by default, also for a Lake cache delivered to Stream) watches the group while
          the run sends. Every 2 minutes it reads the group&apos;s metrics. While a Destination the run routes to (or, when Stream&apos;s own
          Routes decide, any Destination) or the Cribl HTTP Source backs up, the run starts one fewer search (or Collector run) at a time, down to one; after 6
          minutes clear it adds one back until it is at your setting again. Destinations that were already red before the run started are
          ignored. Run status shows it under <em>Handled</em>, the Deliver step turns yellow with <em>Stream is backing up</em>, and the
          run&apos;s log says what backed up. Searches already running are never interrupted. If the app can&apos;t read the metrics (they need
          the workspace&apos;s metrics API), the run says so once and carries on at your setting. Ask Chunker can check a group too
          (&quot;will a 2 TB replay fit default?&quot;).
        </p>
        <StreamReplayDiagram />
        <h3 id="stream-routing">Stream routing: Search → Cribl HTTP → Route → Destinations</h3>
        <p>
          <code>send</code> delivers to the Worker Group&apos;s Cribl HTTP Source (<code>in_cribl_http</code>, port 10200). From there,
          Stream&apos;s Routes decide where the events go. When you choose a Worker Group, New run checks that source: it must exist, be on,
          and send to Routes. If it is off, you can have the run turn it on. Workspaces with Access Control Lists turned on can&apos;t be
          reached by <code>send</code> at all.
        </p>
        <ul>
          <li>
            <strong>Route to Destinations (recommended).</strong> Choose one or more of the group&apos;s Destinations. When the run starts,
            before any chunk sends, it adds <strong>one</strong> Route at the top of the group&apos;s Routing table that matches only
            this run&apos;s events (<code>__inputId==&apos;cribl_http:in_cribl_http&apos; &amp;&amp; sc_route==&apos;&lt;run&gt;_&lt;target&gt;&apos;</code>). With one Destination the Route
            points straight at it; with several, at one Output Router whose rules copy every event to each of them. Every other Route, Route group and comment is sent back
            unchanged. While the run sends, every 5 minutes it checks that the Route is still there, on and unchanged, and that the Output Router, the Destinations and the
            Cribl HTTP Source are too. If one is gone, the run pauses (a Lake delivery holds) and alerts its targets; <em>Resume</em> sets the Route up again and waits for your commit and deploy.
          </li>
          <li>
            <strong>Commit and deploy, after you review; the run waits on hold.</strong> The run never commits or deploys by itself. Once it has added
            the Route (and any Output Router, Lake Destination or Source change), the run is <em>on hold</em>: a dialog and the run
            page&apos;s <em>Stream routing</em> card say exactly which files to commit (only the ones that changed: <code>pipelines/route.yml</code>,
            and <code>outputs.yml</code> or <code>inputs.yml</code> when needed) and which Worker Group to deploy. The run checks every 30 seconds
            and starts sending by itself once the group runs the new version; Stop ends the wait. <em>Review, commit and deploy</em> on the run
            page shows each file&apos;s diff, what the app added, the other uncommitted files it leaves alone and any undeployed changes a
            deploy would also make live (tick to confirm), then commits only the app&apos;s files with a message naming the run and deploys
            that commit. It refuses when a file also holds someone else&apos;s uncommitted edits. Or commit and deploy in Stream. If the files already had someone
            else&apos;s uncommitted edits, or the group has committed changes nobody deployed yet, the run log and New run warn you,
            because your commit or deploy includes them too.
          </li>
          <li>
            <strong>Pipeline.</strong> The Route uses passthru, so events arrive as Search sent them. Pick another of the group&apos;s
            Pipelines to change them on the way. A reusable Route is one per Destination set and Pipeline.
          </li>
          <li>
            <strong>What changes, before you start.</strong> Start&apos;s confirmation lists each Worker Group&apos;s changes: the Route with its
            filter and Pipeline, an Output Router, Lake datasets and Destinations it creates, the Source it turns on, the files you will commit
            and the group you will deploy, and what happens after the run.
          </li>
          <li>
            <strong>One run at a time per Worker Group.</strong> Two runs never change the same Routing table at once: the second shows
            &quot;Waiting for another Chunker run to finish changing …&quot; and carries on when the first is done. The table is saved
            whole, so after each save the app reads it back; if someone saved Routes at the same moment, it applies its Route again on top
            of their table, up to three times, then waits and tries later. A person saving in Stream in the second between the app&apos;s
            read and its save can still be overwritten, because Cribl has no compare-and-set for the Routing table.
          </li>
          <li>
            <strong>Cleanup.</strong> When the run finishes, fails or is stopped, the server-side engine takes out what the run added, even
            with your browser closed. <em>Remove everything the run added</em> (the default) removes the Route, the Output Router and the
            Cribl Lake Destinations the run created (unless another Route or Output Router still sends to one); Lake datasets and their
            events stay, and so does the Cribl HTTP Source if the run turned it on. You can instead only disable the Route, or keep
            everything. Stream keeps running the old version until you <strong>commit and deploy</strong> again: the run page shows a
            dialog and numbered steps with the files and the group, and checks every 30 seconds (for up to a day; <em>Check again</em> after that) until the cleanup is live. The Runs list shows <em>Cleanup: commit and deploy in Stream</em> until then. The card then lists what was removed and what was kept, with a link to open each Lake dataset the run created in Datasets to delete it. Retry puts the Route back. A cleanup that fails doesn&apos;t change the run&apos;s outcome; the run page&apos;s <em>Stream routing</em>
            card shows why and offers <strong>Clean up now</strong>, which can also remove a Route you kept.
          </li>
          <li>
            <strong>Steps and banner.</strong> Wherever you must act in Stream the app shows numbered steps: open Worker Group G in
            Stream (a link to its Routes page, where Commit &amp; Deploy is), commit the listed files (<em>Copy commit message</em>), deploy
            G, and the app carries on by itself. A banner on every page, <em>Stream needs you: commit and deploy</em>, names each group and
            the runs waiting on it.
          </li>
          <li>
            <strong>Dialogs.</strong> The run page shows <em>Commit and deploy in Stream to start sending</em> while the run is on hold, and
            <em>Commit and deploy in Stream to finish the cleanup</em> for an hour after the run ends. It also shows <em>Checking the
            counts</em> and <em>Checking the Lake cache</em> while those run, with a progress bar and the time left. Close them any time;
            the run keeps going. The waiting dialogs close by themselves after 15 seconds (the footer counts down); the commit-and-deploy
            ones stay until you close them. A wait that follows another (the counts, then the late recount) takes over the open dialog,
            and once you have closed a wait dialog, the run&apos;s later waits show only on the page.
          </li>
          <li>
            <strong>Lake data arrives about 5 minutes later.</strong> A Cribl Lake Destination stages events in files on the Worker
            Nodes and writes each file when it closes, after 300 seconds by default (<em>Max file open time</em>). The
            <em> Lake arrival check</em> (on by default, under Processing) waits for it: at least 300 seconds after the last send,
            longer if you set <em>Wait after the last send</em> higher or the Destination keeps files open longer. Then it counts the
            run&apos;s events in each Lake dataset (by <code>sc_route</code>) once a minute, for up to 10 minutes, and compares them with
            what was sent. The run finishes as before, but its verdict stays <em>Not fully verified</em> until the count is in, and the
            Stream cleanup waits too, so the Lake Destination isn&apos;t removed while it still holds staged files. Turning the check off
            leaves nothing confirming the events reached Lake; cleanup still waits 300 seconds.
          </li>
          <li>
            <strong>Check before you start.</strong> When you pick a Worker Group, New run checks it (read-only): which of the files you
            will commit already have someone else&apos;s uncommitted edits, and which changes are committed but not deployed yet. It
            says what your commit and deploy would bring along.
          </li>
          <li>
            <strong>Cribl Lake and Lakehouse.</strong> Under <em>Cribl Lake datasets (optional)</em>, pick a Lake dataset or name a new one,
            then choose <em>Add dataset</em>; it is listed under <em>This run writes to</em>. You create nothing in Stream: the run
            creates the dataset if it is new, adds a Cribl Lake Destination for it (<code>chunker_lake_&lt;dataset&gt;</code>, the same
            settings Cribl uses for one made in Stream) and routes to it, alone or with other Destinations. These app Destinations are
            not listed under <em>Stream Destinations</em>, so the dataset is chosen in one place only. A Lake Destination the run created is removed with
            the rest at cleanup (the dataset stays); one that was already there is reused and left alone. For a Lakehouse dataset, pick the group&apos;s Cribl Lakehouse Destination (type
            <code>cribl_search_engine</code>); the app doesn&apos;t create those.
          </li>
          <li>
            <strong>Reusable Route (the default).</strong> New runs use <em>A reusable Route for every run to these Destinations</em>
            unless you choose <em>A Route just for this run</em> (two commits and deploys, nothing left in Stream; runs, templates and
            schedules saved before 1.3.10 keep the Route they had). Its id and marker come from the Worker Group, the set of Destinations and the Pipeline
            (<code>chunker_shared_&lt;hash&gt;</code>), so every such run shares it. The first run adds it and waits for your commit and
            deploy; kept after a run, later runs find it in place and start at once, with nothing to commit. If someone changed or disabled it, the next run puts it
            back. New run previews the Route (position, id, name, filter, Pipeline, output, Final) and says whether it is already in Stream. <em>When the run ends</em>
            you choose <em>Remove everything the run added</em> (recommended and the default since 1.3.79), disable it, or keep it for later runs to the same Destinations (a schedule, say; a new Lake dataset is a new Destination, so it gets a new Route anyway; runs saved before 1.3.79 keep it as they did); the app does so only when no other active
            run uses it, and otherwise keeps it and logs why. A finished run&apos;s page also offers Remove or Disable, and the Stream map lists it.
          </li>
          <li>
            <strong>Nothing is committed without you.</strong> The engine never commits or deploys; only your press after the review does. If you already committed the
            Route by hand, the run finds nothing to commit and starts at once (deploy the group if you haven&apos;t).
          </li>
          <li>
            <strong>I&apos;ll set up Stream myself.</strong> The app changes nothing in Stream. The events still carry <code>sc_route</code>, and
            New run and the run page show a filter you can copy into your own Route.
          </li>
          <li>
            <strong>Why not QuickConnect?</strong> QuickConnect is set on a whole Source and bypasses every Route, so switching the shared
            <code>in_cribl_http</code> to it would redirect everything any sender delivers there, not just this run. A Route that matches only
            the run&apos;s events is the safe equivalent.
          </li>
        </ul>

        <h3 id="stream-cleanup">Cleanup and partial commits</h3>
        <p>
          Everything the app adds to Stream is named <code>chunker_*</code>, and every commit and deploy it makes covers only those files,
          never anyone else&apos;s changes. For <strong>Send to Stream</strong> the app never commits by itself: <em>Commit and deploy</em> on
          the run page commits only the files the run changed, after you review each diff, and refuses when it can&apos;t read the group&apos;s
          uncommitted changes or a file changed since your review (nothing is committed; review again). For <strong>Stream Replay</strong> the
          app commits only the Collector&apos;s <code>jobs.yml</code> and deploys that commit; a commit or deploy that was cut off is finished on the
          next pass. Each Route, Output Router, Lake Destination and turned-on Source is recorded on the run before it is written, so a run
          stopped mid-setup still cleans up everything. A reusable Route is removed or disabled only when no other run uses it, and kept when
          that can&apos;t be checked. <em>Delete</em> on a run whose Stream items aren&apos;t cleaned up, or whose cleanup isn&apos;t committed and
          deployed, says so and asks again, and bulk delete on Runs skips those runs. The Cribl HTTP Source stays on after a run on purpose,
          since other Routes may use it. The Stream map lists every <code>chunker_*</code> object left in each Worker Group, and removes what
          you choose (or what the cleanup rules make due) committing only its files.
        </p>

        <h3>Lakehouse engines and datasets</h3>
        <p>
          Export to a Search dataset can use an existing dataset (narrow the list by engine) or create a new one, on an
          existing engine or on a new engine whose ID and size you choose. A new engine is created when the run starts;
          the run waits for it to be Ready (up to an hour), creates the dataset, then starts the chunks. Engines are billed
          by size until you delete them, so Start names the engine and size before anything is created. The app never deletes
          or resizes engines.
        </p>

        <h3>Migrating to Lakehouse</h3>
        <p>
          On the Datasets page, choose <em>Migrate to Lakehouse</em> on a Cribl Lake or Amazon S3 dataset. New run opens with that
          dataset as the query and Export to a Search dataset selected; choose the Lakehouse target, the time range and the chunking.
          Add <code>| project-away _raw</code> if the target should not keep the raw event.
        </p>

        <h3 id="splunk">Migrating from Splunk</h3>
        <p>
          New run → Migrate from another tool → <em>Migrate from Splunk</em> copies Splunk data chunk by chunk without a Splunk migration
          service. First say which Splunk: <strong>Splunk Cloud Platform</strong> or <strong>Splunk Enterprise</strong> (guessed from the
          address; <code>*.splunkcloud.com</code> is Splunk Cloud). Then where the data is: <strong>In Splunk</strong> (hot, warm or cold
          buckets), <strong>Archived to S3</strong> (Splunk Cloud: DDSS; Splunk Enterprise: SmartStore or frozen buckets, read through an S3
          dataset with the Splunk partitioning type), or, on Splunk Cloud only, <strong>Archived in DDAA: restore it, then copy</strong>.
          Splunk Enterprise has no DDAA, so the panel shows none of it.
        </p>
        <p>
          <strong>Connect to Splunk</strong> (once): enter the search head (port 8089 unless you give another) and a Splunk token or a user
          and password, then Connect. The app lists what it will create and waits for you: one Generic HTTP API provider,
          <code> chunker_splunk</code>, and five datasets on it (oneshot, job, status, results, indexes); on Splunk Cloud also the
          four DDAA restore calls and their datasets (ddaa_size, ddaa_restore, ddaa_status, ddaa_clear). The token is stored in the
          provider&apos;s Authorization header in Cribl; the app keeps no copy. <em>Change</em> asks for the token again, since Cribl
          doesn&apos;t show it back. Your own providers and datasets are never changed.
        </p>
        <p>
          <strong>What to copy</strong>: type the SPL in the Search box (Simple tab), or pick indexes from Splunk&apos;s own list (with event
          counts and dates; internal ones such as <code>_internal</code> are shown unless you untick <em>Show internal indexes</em>), optionally a sourcetype and more search terms, to fill it (no <code>earliest=</code> or <code>latest=</code>). <em>Use their full range</em>
          sets the run&apos;s dates from the picked indexes. Where the copy lands is the delivery in step 3 (Export to a Lake dataset is
          selected). Each event keeps its own time; Splunk&apos;s internal fields are dropped.
        </p>
        <p>
          <em>Advanced: how the app reads Splunk</em>. <strong>One search call</strong> per chunk (default): oneshot, at most 50,000
          events (<code>maxresultrows</code>), so chunks are sized from Splunk&apos;s own count and a chunk that hits it is marked cut off.
          <strong> A Splunk search job read in pages</strong>, for large volumes: each chunk creates a job, waits for it, reads every page
          and is checked against Splunk&apos;s result count; a failed page starts a new job for Search only, Lake cache and tagged exports,
          and Direct to Stream reads the same page again. Pick the chunk size yourself in this mode. You can also use Generic HTTP datasets
          you set up yourself (the endpoints are listed). Keep parallel searches at a time within the Splunk role&apos;s search quota
          (<code>srchJobsQuota</code>); Splunk Cloud needs REST API access and Cribl Cloud&apos;s addresses allowed on port 8089.
        </p>

        <h3 id="ddaa">Restore from DDAA, then copy</h3>
        <p>
          Splunk Cloud only. DDAA data can&apos;t be searched until Splunk restores it into the index, for exactly 30 days (up to 24 hours,
          against your restore entitlement; Splunk refuses an overlapping range). Choose <em>Archived in DDAA</em>, pick the indexes and set
          the Time range, and <strong>Restore from DDAA</strong> walks Splunk Web&apos;s steps through the connection: sign in (the token needs{' '}
          <code>indexes_edit</code>), Settings › Indexes, the indexes, the date range, <em>Check size</em>, an optional email, then{' '}
          <em>Restore</em> after you confirm, and <em>Restore status</em>. Or choose <em>Me, in Splunk Web</em>, open Settings › Indexes there,
          and tick <em>I requested the restore</em> (also for data already restored). Splunk documents no restore API: the app sends the
          calls Splunk Web makes, which aren&apos;t yet tested against a live DDAA stack, so Splunk Web stays the fallback.
        </p>
        <p>
          The run waits before any chunk. Every few minutes it counts the indexes over the range (<code>| tstats count</code>) and reads the
          restore status. It copies once Splunk says Success, or the count rose above what was there when the restore was asked for and
          held twice. Then it sends a <em>restore ready</em> alert to the run&apos;s notification targets and copies with any delivery (Lake,
          Lakehouse, Search only, Direct to Stream, the Lake cache). It fails after the wait you set (48 hours by default) or on Failed,
          Expired or Cleared; Retry waits again. The run page&apos;s <em>Restore from DDAA</em> card has <em>Start copying now</em>,{' '}
          <em>Restore failed</em> and, when it ends, <em>Clear restore</em>. The run warns at day 25 of 30, reminds you to clear the restore
          at the end, and New run warns when another run restored the same indexes and range. Before the restore, Test query and
          Recommended chunks see only what is searchable now, so pick the chunk size yourself.
        </p>

        <h3 id="simple-query">Simple and Advanced query</h3>
        <p>
          When migrating, the Search box has two tabs. <strong>Simple</strong>: type the tool&apos;s own query, for Splunk the SPL as in
          Splunk&apos;s search bar (<code>index=_internal sourcetype=splunkd</code>). <strong>Advanced (KQL)</strong>: the full query the app
          builds around it, read-only. A run&apos;s page shows the same as <em>Basic</em> and <em>Advanced</em>. <em>Test over</em>, under Test
          query, picks the window to test (all time isn&apos;t offered when migrating; the run&apos;s time range, set in step 1 and carried to step 2; the first chunk&apos;s; or the last 15 minutes to 7 days); Fields samples the same
          window through the run&apos;s query.
        </p>

        <h3 id="vendors">Migrating from other tools</h3>
        <p>
          <strong>Under development.</strong> Migrating from other tools is still being tested against real systems: New run marks the
          tile and shows a warning with <em>Send feedback</em> (an email to david@cribl.io). Picking the tile again closes the tool list.
          New run → <em>Migrate from another tool</em> has a tile for <strong>Exabeam</strong> (events, alerts, cases),
          <strong> Grafana</strong> (Loki logs with LogQL, Prometheus or Mimir metrics with PromQL, Tempo traces with TraceQL),
          <strong> Elastic</strong> (documents in an index, with a Lucene query), <strong>Datadog</strong> (logs, spans, metrics, events,
          audit), <strong>Databricks</strong> (rows of a table or SQL query) and <strong>Cortex XSIAM</strong> (XQL over any dataset;
          alerts, incidents, audit). <em>Any API</em> covers New Relic (NRQL), Microsoft Sentinel (Log Analytics KQL), Falcon LogScale,
          OpenSearch, Graylog, Jaeger, and <em>Another API (custom)</em> for any JSON API that takes a time range.
        </p>
        <p>
          Same three steps as Splunk. <strong>1. Connect</strong> (once): the address, region or site and a key. The app lists what it
          will create and waits for you: one Generic HTTP API provider, <code>chunker_&lt;tool&gt;</code>, and one dataset per kind
          of data. Keys stay in the provider in Cribl; the app keeps no copy. <strong>2. What to copy</strong>: the kind of data and a
          query in the tool&apos;s own language; the app builds the KQL query from it (read-only in the Sources step). <strong>Where it lands</strong>
          is step 3. Each chunk asks for its own window and keeps each event&apos;s own time. Chunks are sized under each API&apos;s limit per
          call (Exabeam 3,000; Elastic 10,000; Datadog logs 5,000; XSIAM alerts 100) and a chunk that reaches it is flagged and split where
          that is safe.
        </p>
        <p>
          For a custom API give the endpoint path with <code>${'{'}startTime{'}'}</code>, <code>${'{'}endTime{'}'}</code> and optionally
          <code> ${'{'}query{'}'}</code>, the method and body, where the events are in the response, the time format, the event time field
          and the most events per call. XSIAM&apos;s XQL starts a query per chunk, waits for it and reads up to 1,000 results (chunks that find
          more are split first). Databricks statements must finish within 50 seconds. These connectors follow each vendor&apos;s API docs and
          haven&apos;t been run against the tools yet: use <em>Test query</em> before a long run. <em>Advanced: how the app reads …</em> lists the
          endpoints.
        </p>

        <h3>Re-partitioning by hour</h3>
        <p>
          A source partitioned only by day (Amazon Security Lake writes <code>…/eventDay=20230428/…</code>) makes every search list
          and read a whole day of objects, even for one hour. Choose <em>Re-partition by hour</em> on the dataset. New run exports it to
          a new Lake dataset; Cribl Lake partitions every dataset by <code>_time</code> down to the hour. <em>Partition time</em> is <code>_time</code> by
          default; choose <em>A time field from the event</em> to set each event&apos;s <code>_time</code> from its own field first (for Security
          Lake, <code>time</code> in milliseconds; for CloudTrail, <code>eventTime</code>), so a day&apos;s events don&apos;t all land in one hour. The field can be an epoch
          number in any unit or a date and time as text (ISO 8601, RFC 2822, Apache, US or syslog); it is converted to epoch seconds. Times
          without a zone are read as UTC unless you choose the zone they were written in; <em>Keep the source&apos;s _time in _time_source</em> keeps
          the original. When <em>Test query</em> finds a field that is a better time than <code>_time</code>, it suggests it with a <em>Use</em> button. The panel is in step 1, under <em>Test query</em>: its example
          event is one of Test query&apos;s events, and it lists its fields; <em>How the folders change</em> shows its folder as <code>%Y/%m/%d</code> and as
          <code>%Y/%m/%d/%H</code>. <em>Check event time</em> reads Test query&apos;s window (all time by default) and shows how many hours a sample spans. The new dataset is Parquet (you can switch it to JSON). Chunks are whole days,
          because shorter ones each list the whole day again. If Cribl refuses the format, the dataset is created with
          Cribl&apos;s defaults and the run log says so.
        </p>

        <h3>Datasets, fields and summaries</h3>
        <p>
          The Datasets page lists every Search dataset you can read, with its kind (Lakehouse, Cribl Lake, Amazon S3, Generic HTTP API, Snowflake, ClickHouse…) and a filter for each kind; Generic HTTP API datasets also name their provider, as New run&apos;s Datasets picker does. Dataset views (a dataset defined by a Cribl Search query over other datasets) are listed too, with the kind Dataset view: search, summarize or run on one like any dataset; it is read only here, never an export target, and its query shows only to people who can change it. A run on a view needs the app&apos;s read grant on the view, added in 1.3.66: without it, Cribl refuses every chunk with &quot;All the datasets addressed in this query are disallowed by permissions&quot;, and the run now fails once, saying so, instead of chunk by chunk. Open one to see its fields, inferred from a sample of recent
          events, with types, coverage, distinct values and top values. The Summarize tab builds a <code>summarize</code> from the
          fields you pick; preview it on the sample, or run it over a long range as a chunked run. Each chunk is summarized separately,
          so prefer count, sum, minimum and maximum, which can be added up across chunks.
         Cribl Edge datasets (an Edge fleet&apos;s own logs, metrics and state) are not shown or offered anywhere in the app.</p>

        <h3>Searching what a run wrote</h3>
        <p>
          A run that exported to a dataset has a Results tab. Run any search there, or pick an example made for the run: the
          latest events, events over time, a check that each field kept with <code>| project</code> arrived, top values, and
          events per chunk attempt. Exports tagged with <code>sc_run</code> keep the examples to that run's events. If the run did
          not keep <code>_time</code>, search &quot;Since the run started&quot;.
        </p>

        <h3 id="search-jobs-in-detail">Search jobs and the job viewer</h3>
        <p>
          Searches you start in the app run as background jobs in Cribl Search, so leaving the page or closing the app doesn&apos;t
          stop them. Choose Run in background to stop waiting for one; a search still running after 2 minutes moves to the
          background by itself. The Search jobs page lists them, or your whole Search history, and lets you open, cancel or delete
          each job. Runs keep their chunk jobs going too, with the app closed.
        </p>
        <p>
          Select a chunk's search job to open it in the app. You can see its query, status and results as events (as Cribl Search shows them: one line each,
          click one for its fields with their types, + opens objects and arrays), as a table (summarize-like queries open on it) or as a
          field summary. Since 1.3.123 <code>_raw</code> comes first and <code>_time</code> second, as in Cribl Search, and a JSON{' '}
          <code>_raw</code> opens as a tree to expand and collapse, with a toggle back to plain text. Test query, the sample check, the tried window and the Search panels show events the same way; the Search panels switch between Events and Table. Rerun read-only runs the query again without <code>export</code> or <code>send</code>, so nothing is
          written twice. Search these results reads the job's stored results with <code>$vt_results</code> without rerunning it.
          This only works on completed jobs. An export job run with tee off holds only its write statistics.
        </p>
        <p>
          Runs search as the app, so Cribl Search History lists their jobs under All History, not My History. Cribl&apos;s pages can&apos;t be shown inside the app, so Open in Cribl Search opens a new browser tab.
        </p>

        <h3>Deleting datasets and runs</h3>
        <p>
          On the Datasets page you can delete Lakehouse datasets and Cribl Lake datasets you created. The app asks you to type the
          dataset name or DELETE first; the copy button beside the prompt copies the name so you can paste it. Cribl Search&apos;s own Datasets page never deletes Lake datasets (it calls them system
          datasets); the app deletes them in Cribl Lake. The dataset and all its events are removed. <code>main</code>, engine metrics datasets, built-in Lake
          datasets, federated datasets and datasets a run is still writing to can&apos;t be deleted (the Generic HTTP API datasets left by Search Splitter, the app&apos;s old name, can: that removes only their definition, 1.3.81): a dataset a running or paused run is sending to shows <em>In use</em> in the list and <em>This dataset is in use</em> on its page, and Delete dataset stays off until the run is stopped or finishes. Dataset lists leave out Cribl&apos;s own <code>cribl_internal_logs</code> and <code>cribl_lookups</code>. On the Runs page, select runs
          and choose Delete runs. You can also delete their search jobs from Cribl Search history. Data the runs wrote is not touched.
        </p>

        <h3>Dataset Intelligence</h3>
        <p>
          Dataset Intelligence has Cribl AI write a reference file for a log dataset, which Cribl Search investigations use to choose
          datasets and write queries. Enable, regenerate or turn it off on the dataset's Dataset Intelligence tab. It takes 2 to 3
          minutes and needs Cribl AI enabled for your organization.
        </p>

        <h3>Row limits and auto-split</h3>
        <p>
          The row limit (&quot;max results per search&quot;) caps how many results a search job keeps. It cuts off Search only runs,
          Direct to Stream sends and Lakehouse exports with tee on. It does not cut off Lake exports or the Lake cache, which write
          every event; with tee on, their job just keeps the first results, so the chunk&apos;s count is shown as at least that number.
          A chunk that may be cut off is flagged. For Search only runs, the app can split such a chunk in half and run both
          halves, down to one-minute windows. Direct to Stream chunks are flagged instead, because the events have already been sent.
        </p>

        <h3>Sizing chunks by events per search</h3>
        <p>
          Next to the chunk size, choose <em>Size chunks by events per search</em> and enter about how many events each search should
          handle (50,000 by default; up to the results limit of the app&apos;s Usage Group). The app turns that into a chunk length from the estimated event rate (whole minutes, or hours and days when exact),
          and so sets how many searches the run makes: more events per search means fewer, bigger searches. Nothing is dropped. It
          says what the busiest chunks would hold and warns when they would pass the results limit. On a running or paused run,
          <em>Pacing</em> offers the same choice, using the rate the finished chunks actually saw. With adaptive sizing on,
          chunks that turn out to hold well over the number are halved before they start.
        </p>

        <h3>Adaptive chunk sizing</h3>
        <p>
          On by default. Once two chunks have finished, the app estimates each chunk that has not started from what they returned and how
          long they took, and halves any that would come close to the row limit or half the chunk timeout. Only chunks that have not
          started change, so nothing is redone. A Search only chunk that times out is split in two instead of retried whole.
        </p>

        <h3 id="coordinator">Throughput tuning, launch gap and stall detection</h3>
        <p>
          Cribl Search writes every <code>export</code> from its coordinator, and a <code>send</code> after <code>sort</code>,
          <code>summarize</code>, <code>join</code> or <code>limit</code> also gathers its events there first. So past a point, more chunks at a
          time only queue behind that one node. Three safeguards, under <em>Limits, retries and extra fields</em> in New run, are on for new runs:
        </p>
        <ul>
          <li><strong>Tune parallel searches at a time to throughput.</strong> The run starts at about half your setting, but at least 2 (since 1.3.76), and, after each measurement (at least 5
            minutes), adds about a quarter more (15, 19, 24, 30) while events delivered per minute rise by at least 10%. When a step stops helping, it
            goes back to the last number that did, holds for 15 minutes, then tries again (before 1.3.59 it added one at a time, so 15 to 30 took over an hour).
            It never runs more than your setting. The run&apos;s settings line shows the current number, for example <em>2 of up to 4 at a time</em>.
            Turn it off to run your number from the start.</li>
          <li><strong>Start chunks at least N seconds apart</strong> (10 by default), so their searches and their delivery don&apos;t all begin
            together. It is an average: a step can start one chunk per N seconds since the last start, so the server-side engine, which steps
            about once a minute, fills every free slot at once.</li>
          <li><strong>Restart a chunk with no progress after N minutes</strong> (15 by default). The engine first reads a running search&apos;s
            metrics after 2 minutes, then about once a minute. If they stop moving, the search is canceled and retried where that can&apos;t duplicate data, and split
            in half if it stalls again. A Direct to Stream or untagged export chunk that may already have delivered events is left failed for
            you to check. Keep it below <em>Cancel a chunk after</em>.</li>
        </ul>
        <CoordinatorDiagram />
        <TuningDiagram />
        <h3 id="recommended-approach">Recommended approach</h3>
        <p>
          Under <em>Delivery</em> in New run, the app suggests a faster approach when the size or the query calls for one. It never changes
          anything by itself: each card explains why, lists what gets better and what you give up, and waits for you to choose.
        </p>
        <ul>
          <li><strong>Use Stream Replay</strong> (1.3.127) comes first when a run moves a lot of data in bulk (10 million events, 100 GB, or with
            no size estimate a week or more) from one Cribl Lake or S3 dataset into Lake, Lakehouse or Stream, and its query only reads it. A
            Collector in Stream reads the files directly, with no search in between. It shows in step 1 too, before you choose an approach,
            and one click switches to Stream Replay with that dataset as the source. A search stays the right way when the query selects
            fields, summarizes or aggregates, finds terms or filters, joins other data or changes the events, and the card isn&apos;t shown
            then.</li>
          <li><strong>Use Direct to Stream</strong> for a Lake or Lakehouse export or a Lake cache run of 100 million events or more, 1 TB or more,
            or a month or more without a size scan. Every export is written by the Search coordinator; <code>send</code> runs on every executor.
            Before you switch: the Worker Group needs a route to where the events should land, a chunk that fails part-way is not retried on
            its own, and a Lake cache run loses its cache check and its several destinations. If the query ends with <code>summarize</code>,
            <code>join</code> or similar, the card explains that send would gather on the coordinator too, without offering the switch.</li>
          <li><strong>Remove sort</strong> for Direct to Stream queries that sort: sorting is per chunk anyway and keeps send on one node.
            <code>summarize</code>, <code>join</code>, <code>limit</code> and similar are explained only, because removing them changes what is sent.</li>
          <li><strong>Turn on throughput tuning</strong> when it is off and 3 or more searches run in parallel.</li>
        </ul>
        <p>
          <em>Keep my choice</em> folds a card into a one-line note (<em>Show why</em> opens it again), and the Start summary still lists what
          was recommended. Chunker&apos;s plans carry the same recommendations, and Chunker asks before changing the run.
        </p>

        <h3 id="diagnose">Diagnose slowness</h3>
        <p>
          In a run&apos;s <strong>…</strong> menu once a chunk has finished. It reruns the slowest finished chunk&apos;s window as a count-only
          search, without its export or send, so nothing is written, and compares the two times. If reading alone is much faster, delivery is the
          slow part (for exports, the coordinator): try Direct to Stream, fewer parallel searches at a time, or throughput tuning. If it takes about as long,
          the source is: use smaller chunks, filter earlier, keep fewer fields. The result stays on the run&apos;s page. When delivery is the slow part of an export, <em>Open in New run with Direct to Stream</em> copies the settings with send instead; nothing starts until you choose Start, so cover only the time the run has not delivered. Keep the dialog open while
          it runs; one test can be skewed by other searches running at the same time.
        </p>

        <h3>Pausing and resuming</h3>
        <p>
          <em>Pause</em> stops new chunks from starting. Chunks already running finish and are counted, so nothing is cut off
          or written twice. The run shows Paused until you choose <em>Resume</em>, which starts the waiting chunks again. A paused run
          keeps its place for as long as you like; <em>Stop</em> still cancels it.
        </p>
        <p>
          Because Pause never cuts a search off, a run always picks up at the next waiting chunk. The Paused notice names that
          chunk, its window and the finished chunks it keeps, Chunk sleeps there and in the chunk&apos;s Status cell
          (<em>Paused here</em>) until you resume, Activity logs <em>picking up at …</em>, and Validation&apos;s coverage check
          says the run was paused and resumed with nothing searched twice or skipped (1.3.80). <em>Stop</em> is different: it
          cancels running searches part-way. <em>Retry unfinished</em> then picks those chunks up exactly for an export with event
          tags (it counts what each stopped search wrote and writes only the rest) and re-runs them cleanly for a Lake cache. For
          Direct to Stream, untagged exports and Stream Replay it asks first: run them again from the start, which may deliver
          some events twice, or leave them stopped and re-run them from Validation once you have checked the destination.
        </p>
        <p>
          On the Runs page, a paused run has <em>Resume</em> and a stopped run <em>Retry</em> in its Actions, so you don&apos;t have to
          open it (1.3.81). Chunk tables (the Chunks tab, Validation, Search jobs and Export results) scroll inside a window of about
          20 rows with the header kept in view.
        </p>
        <p>
          A run that waits for each chunk pauses a few seconds after each one (10 by default). Meanwhile the next chunk&apos;s
          Status cell shows Chunk holding a stopwatch that counts down to its start (<em>Starts in 0:07</em>); the same Chunk
          sits beside the run&apos;s status line and on the folded chunk table.
        </p>
        <p>
          <strong>Adjust a run while it goes.</strong> Everything about a running or paused run is changed from the top of its page,
          without stopping it or losing a chunk: <em>Pause</em> and <em>Resume</em>, <em>Parallel searches: N</em>, <em>Pacing</em>
          and <em>Stop run</em>, also gathered in the <em>Controls</em> panel below, and <em>Re-run failed (N)</em> (<em>Re-run failed and skipped (N)</em> when some were skipped or stopped) for the chunks that didn&apos;t finish. Running searches always finish first, and the chunks still to come are re-planned to cover exactly the
          same time, so nothing is searched twice or skipped. When the run slows down by itself (Cribl throttling new searches,
          searches queued behind others, Stream backing up), the page says why.
        </p>
        <p>
          <strong>Run controls panel (1.3.98).</strong> <em>Controls</em> at the top of a running or paused run opens a panel beside the
          page, which stays usable while it is open. It holds <em>Auto</em> or <em>Manual</em>, <em>Pause</em>/<em>Resume</em>,
          <em>Stop run</em>, <em>Parallel searches at a time</em> (− / + and <em>Apply</em>) and <em>Change pacing…</em>. Below them:
          <em>Why this speed</em>, one sentence naming what holds the run back now (Cribl&apos;s cap, throttling, tuning, Stream,
          Search sharing or waiting for each chunk) and what else is searching; <em>Room in Cribl Search</em>, what Cribl allows now,
          what runs and what is free; and <em>Other searches</em> by kind (this run, other Chunker runs, ad hoc searches by people,
          scheduled searches by name, dashboards, notebooks, agentic searches, API and MCP clients, other apps), each with running
          and queued counts and who ran it. Search history is read every 30 seconds while the panel is open; <em>Refresh</em> reads it
          at once. API and MCP clients look the same in Search history, so they share a row. The panel stays open on the next run
          page until you close it.
        </p>
        <p>
          <strong>Auto or Manual.</strong> <em>Auto</em> (the default; Settings &gt; Search sharing &gt; <em>Run control for new
          runs</em>): the app tunes parallel searches to throughput, up to your number, and makes room for other searches as Search
          sharing says; a number you set is its new starting point. <em>Manual</em>: your numbers stand, tuning is off and Search
          sharing only suggests. In both, the run still backs off when Cribl throttles or drops searches, caps the app&apos;s searches
          or Stream backs up. Switching is logged; turning Auto on never slows a run down. Runs made before 1.3.98 show Auto when
          throughput tuning is on, Manual otherwise, and behave as before.
        </p>
        <p>
          Under the run&apos;s status, the summary shows <em>Source → Time range → Destination</em> in full (1.3.97): the datasets (or
          the tool, Collector or bucket) and the query when it does more than name them, the exact range with its time zone, how long
          it is and its chunks, and every destination with its kind and how the events get there. Under them (1.3.130) it lists what the
          run really did: the events moved, the busiest, quietest and slowest chunks, retries (and failed or halved chunks) and the events
          that went into each destination.
        </p>
        <p>
          <em>Parallel searches: N</em> at the top of a running or paused run changes how many searches run at a time. Running
          searches are never interrupted: lower it from 3 to 2 and the three running finish, then two run at a time; raise it and more
          start within about a minute. When the run's searches wait in the Cribl Search queue for more than a minute (searches past
          your Usage Group's limit, often because of searches outside the app), the run page says so, with how many other searches
          Search history shows running and who ran them. Lower the number, pause until they finish, or wait.
        </p>
        <p>
          <em>Pacing</em> on the run page (while it runs or is paused) re-plans the chunks that have not started at a new size, and
          changes how many run at a time, waiting for each chunk and the pause after each. Finished, running and retried chunks keep
          their size, and the new chunks cover exactly the same time, so nothing is searched twice or skipped. A running run carries
          on with the new settings; a paused one carries on after Resume. When chunks fail or retry, the run page offers
          <em>Adjust remaining chunks</em>, which opens Pacing with smaller chunks and a longer pause filled in. The run page shows the time left (after Resume, while paused)
          and the estimated total; before any chunk finishes, it uses the estimate New run made.
        </p>

        <h3>Retries, throttling and stopping</h3>
        <ul>
          <li>A failed chunk is retried automatically with a growing delay. When Cribl Search throttles new searches, the app waits and does not count it as a failed attempt. It also lowers how many chunks run at a time, and raises it by one every two minutes without another refusal, back to your setting.</li>
          <li>Cribl Search sometimes refuses to start a search with a bare <em>Forbidden</em> (HTTP 403) while it is under strain, right after a search ran out of memory or while it throttles. Since 1.3.99, once Cribl has accepted a run&apos;s searches, the app treats such a 403 like throttling: the chunk waits and tries again, and only six refusals in a row fail it. A 403 on the very first search still fails at once. <strong>Re-run failed (N)</strong> at the top of the run page re-runs failed chunks while the run goes or is paused (since 1.3.101 <strong>Re-run failed and skipped (N)</strong>, which also covers skipped and stopped chunks). When the job dialog says <em>Couldn&apos;t reach Cribl Search</em>, Cribl didn&apos;t answer (for example HTTP 503); the job isn&apos;t gone, and the status shown is the last one seen; chunks Cribl never started wrote nothing, so they add no duplicates.</li>
          <li>Pause lets running searches finish and starts no new ones; Resume carries on, and starts the next chunk straight away, without the pause after each chunk or a retry&apos;s wait (1.3.101). Stop cancels running searches. Retry unfinished re-runs failed or stopped chunks and keeps the completed ones.</li>
          <li>When Cribl refuses a cancel, the app cancels the search as the app through its backend endpoint (which may act only on searches the app started). Refused cancels are retried for 15 minutes; then the run stops waiting for them and its Activity names the searches. A minute after Stop, a run that still hasn&apos;t stopped shows <em>This run hasn&apos;t stopped</em> with <strong>Force stop</strong> (also in the run&apos;s … menu): it cancels every search it can, marks the run Stopped and stops waiting. On a run that has already finished and is only waiting for those searches, it cancels them and stops waiting, and the run keeps its result.</li>
          <li id="canceled-in-cribl"><strong>A search canceled in Cribl Search.</strong> When someone cancels one of a run&apos;s searches in Cribl Search (its Search History or the job&apos;s page, or the API), or a Stream Replay Collector job in Stream, the app stops the whole run the way Stop does: it cancels the run&apos;s other searches, starts nothing more and marks the run Stopped, with no failed chunk and no failure alert. The run page says which search was canceled; <strong>Retry</strong> runs what didn&apos;t finish. Cribl reports a canceled search as completed and says it was canceled only in the job&apos;s details (&quot;User canceled execution&quot;), so the app reads them once when a search ends and never counts a canceled one as done. Cancels Cribl makes itself because its search queue is full are throttling, not a stop: the app waits and runs those chunks again.</li>
          <li id="all-time"><strong>All time and where the data starts.</strong> For Cribl Lake, Lakehouse and bucket datasets
            (S3, Azure Blob, GCS, Amazon Security Lake) the time range&apos;s Quick selections start with <em>All time</em>: from the hour
            of the first event to now. The app finds it without reading the data: a Lakehouse dataset&apos;s own statistics, the hours in
            a Lake dataset&apos;s object paths, or a bucket&apos;s oldest object less a day. Splunk, other tools and Generic HTTP API datasets
            don&apos;t offer it, because their data isn&apos;t Cribl&apos;s to list. A range that starts more than a day (or a tenth of the
            range) before the data is trimmed to the first event&apos;s hour (<em>Starts at the data&apos;s first event</em>, with
            <em>Undo</em>). Migrate to Lakehouse and Re-partition by hour start at All time. While a run goes, chunks before the first
            event are marked done with no data, without a search; and a newest-first run whose 3 oldest finished chunks found
            nothing runs one <code>| limit 1</code> search over everything older and, when there is nothing, marks the rest
            <em>Not searched: no data before …</em>. Chunks with data are never skipped on a guess.
            While the app looks, New run says so under the time range (how, and for how long), then where the data starts;
            Migrate to Lakehouse and Re-partition by hour start at All time as soon as it is found. <em>Stop</em> beside it ends the
            find, and so does picking any other range while it runs: its search is cancelled in Cribl Search and the range you picked
            stays (1.3.96). A Lakehouse dataset without statistics, or Lake objects in custom folders, can&apos;t say without a search:
            <em>Find it with a search</em> reads every event&apos;s time once.</li>
          <li id="workers-settle"><strong>Waiting for the Workers after a deploy (1.3.110).</strong> When Stream Replay saves its
            Collector, it commits and deploys the Worker Group, and the deploy restarts the Workers&apos; processes. A chunk started
            then loses tasks (<em>worker … has down processes</em>). So before the first chunk the app waits until every connected
            Worker is healthy and runs the new version, on two checks 20 seconds apart and at least 30 seconds after the deploy. The
            run page says what it is waiting for. After 3 minutes it starts anyway, with a warning.</li>
          <li id="lineage"><strong>What an earlier run copied into a dataset (1.3.110).</strong> When a run that writes to a Cribl
            Lake or Lakehouse dataset ends, the app keeps a small record in its own store: the run and the time range it wrote in
            full (chunks that failed are left out). The record stays after the run is deleted. When a new run reads that one dataset,
            for example to move a Lake dataset on to Lakehouse, New run sets the time range to what the dataset holds and says so
            under the time range, with <em>Undo</em>. It names the run, says how much of the range wasn&apos;t written (re-run the
            failed chunks of that run first to fill it), and offers <em>Leave out retried attempts</em>, which reads only the
            final attempt of each chunk, when retried attempts left extra events. A copy of a run keeps its own range and offers
            <em>Use this time range</em> instead.</li>
          <li id="skip-chunks"><strong>Stop or skip one chunk.</strong> While a run goes, the Chunks table has <em>Skip</em> beside each
            waiting chunk and <em>Stop</em> beside each running one; <em>Stop or skip shown</em> does it for every unfinished chunk the
            filter shows (type a date in Filter chunks to pick a stretch, such as windows with no data). The rest of the run carries
            on. Those chunks end stopped, Validation shows them as not completed, and <em>Retry unfinished</em> runs them later. To
            stop everything, use the run&apos;s Stop.</li>
          <li id="engine-500"><strong>The server-side engine answered HTTP 500.</strong> In 1.3.82 to 1.3.84 the backend needed a Node
            package Cribl&apos;s backend runtime doesn&apos;t have, so every engine call failed (Cribl&apos;s internal logs say
            <code>handler threw: cannot resolve module: module</code>). Install 1.3.85 or later; runs carry on where they were.</li>
          <li id="run-too-big"><strong>Runs with many chunks.</strong> Cribl keeps each app-store value under 100 KB. Since 1.3.82 a bigger
            run is stored compressed, and split over a few keys when still too big; before that, a run with hundreds of chunks failed
            every save (HTTP 413) and the engine stopped driving it. Such a run shows <em>Drive it again</em>: it saves the run again and
            hands it back to the engine (nothing started while it couldn&apos;t be saved; a Stop you asked for applies then). The Runs
            list&apos;s trash also works for a run whose engine hasn&apos;t saved it for 10 minutes.</li>
          <li id="run-cant-be-saved"><strong>The engine can&apos;t save a run.</strong> When the app store keeps refusing a run, the run page says so (<em>The engine is having trouble saving this run</em>). Alerts still go out at most once each: every alert is recorded in the app store before it is sent, apart from the run, and a run sends no more than its <a href="#alert-limit">alert limit</a> (20 in any hour unless you set one). A Stop is saved with a shortened log when the full run won&apos;t fit; when nothing can be saved, or after 5 failed saves in 10 minutes, the engine stops driving the run, so nothing more is searched or sent. <strong>Delete run</strong> is then offered even though the run looks active (also when the engine hasn&apos;t saved it for 10 minutes): deleting it is what removes it for good.</li>
          <li><strong>Provisioning.</strong> Cribl Search starts compute only when a search needs it, so the first search on a dataset after a quiet spell can wait while Cribl shows <em>Provisioning instances...</em> or <em>Getting instances ready...</em>. The app shows the same notice at the top of the page, on Test query and as a <em>Provisioning</em> pill on the chunk, and that wait (up to 5 minutes) doesn&apos;t count against the timeout. The Fields drawer and Explore show it too. Before any search, picking a v2 dataset in New run (and the Fields drawer) reads Cribl&apos;s <code>.show compute</code> and says whether <em>Search v2 compute is running</em> (and in which region, and when Cribl stops it if idle) or <em>asleep</em>: then the first search starts it, about 15 seconds from a stopped machine, a few minutes for a new one. When Cribl couldn&apos;t provision compute, Test query and the app&apos;s other small searches try once more.</li>
          <li>If an engine stops in the middle of launching a Direct to Stream chunk, the app marks that chunk failed instead of launching it again, because it may already have sent events.</li>
        </ul>
        <RecoveryDiagram />

        <h3>Validation</h3>
        <p>
          The Validation tab starts with one verdict for the run: <em>No dropped data found</em>, <em>Some evidence needs review</em> or
          <em> Not fully verified</em>, with tiles for chunks verified, events counted, sent and dropped. Under it, the checks for the whole run:
          the chunk windows cover the whole range with no gaps or overlaps, every chunk completed, none reached the row limit, send or
          export dropped nothing, and, when turned on, the source counts and the late-data recount (shown as <em>Off</em> otherwise, and
          left out of the verdict).
        </p>
        <p>
          <strong>Chunk by chunk</strong> gives each chunk a verdict (<em>Verified</em>, <em>Needs review</em> or <em>Not verified</em>) with
          its reason: the row limit, dropped events, a source count that differs, late data, or a count Cribl didn&apos;t report. A <em>Total</em> row at the bottom, bold on a darker band, adds up each column and says how many chunks were verified.
          <strong> First and last events</strong> on a row runs two read-only searches over that chunk&apos;s window (the run&apos;s query
          without its send or export, sorted by <code>_time</code> each way, 5 events each) and says whether the events fall inside the
          window, start included and end excluded. Events outside it point to a time-zone or <code>_time</code> problem. Nothing is sent.
        </p>
        <p>
          <strong>Refresh counts from Cribl</strong> appears when some completed chunks have no recorded figures (runs from older builds, or
          metrics Cribl hadn&apos;t published yet). It reads them from each chunk&apos;s search job again, without rerunning anything, and says
          how many it updated and how many Cribl no longer has. The figures come from Cribl Search, so they don&apos;t show what the destination received.
        </p>
        <p>
          <strong>Events arrived in Lake</strong>, for runs routed to a Cribl Lake Destination through Stream, waits at least 300
          seconds after the last send (Stream writes a staged file only when it closes), then counts the run&apos;s events in each Lake
          dataset once a minute for up to 10 minutes. It shows <em>Waiting</em> with a countdown until then, needs review when fewer
          events arrived than were sent, and shows <em>Off</em> when the check was turned off.
        </p>
        <p>
          <strong>Details</strong> on a row shows everything recorded about the chunk: its window, status, attempts and re-runs, counts,
          data read, search time, its search jobs, what Validation found and its own log lines, with <em>Download this chunk&apos;s log</em>.
          <em> Download the run&apos;s log</em> at the top saves the whole log as tab-separated text.
        </p>
        <p>
          <strong>Re-run</strong> is on chunks that aren&apos;t verified and have finished, failed or stopped; <em>Re-run the chunks that need
          review</em> does them all. The app first says what it does to the data. Search only: the new job replaces the old and nothing is
          sent. A Lake cache not yet sent: the window goes into the cache again with a new attempt tag, and only the new attempt is
          delivered. Direct to Stream and exports deliver the chunk&apos;s events again, so the destination gets the ones it already has
          twice, and the button says <em>Re-run and send duplicates</em>. A Lake cache that was already sent can&apos;t be re-run in place;
          <em> Run this window again</em> opens New run for just that window. The earlier job stays openable and exportable.
        </p>


        <h2>AI assistant and automation</h2>
        <p>
          <strong>Ask Chunker</strong> (in the navigation) can use everything in the app from a prompt. It can:
        </p>
        <ul>
          <li>list and explain runs, and read their reports, chunk queries, single chunks, logs and Validation checks;</li>
          <li>plan a run with an estimate and the recommended chunk size, then start it, or run an earlier run again;</li>
          <li>
            guide you through a new run in New run&apos;s three steps (Sources, Processing, Destinations): one question at a time, with a few
            choices from your workspace and a one-line recap after each step. Then it starts the run, or opens it in New run filled in at the
            step to check (<em>Open the plan in New run</em>; nothing starts until you press <em>Start run</em>). The drawer opens on goals such
            as <em>Replay S3 or Lake data through Stream</em> and <em>Copy a dataset to Lakehouse</em>;
          </li>
          <li>
            pause, resume, resize, retry or stop a run, re-run chosen chunks (the card says when that sends duplicates), refresh counts, clean
            up a finished run&apos;s Stream Routes, and deliver a Lake cache (or redeliver only its failed batches);
          </li>
          <li>list Search history (this app&apos;s searches or everyone&apos;s), open a job and page through its results, run a quick read-only search, and cancel a job;</li>
          <li>
            search the app&apos;s logs, check its health, and sum up what happened while you were away. When you open Ask Chunker after 30 minutes
            or more, it offers <strong>What happened since your last visit</strong>.
          </li>
          <li>size and create Lakehouse engines;</li>
          <li>
            check a Worker Group&apos;s task slots and sizes, and plan a Stream Replay run that scales the group up for the run and back. It
            does that only when you ask, because Cribl.Cloud bills the bigger size while it is set;
          </li>
          <li>create, change, or turn schedules and settings on and off.</li>
        </ul>
        <ul>
          <li>
            Chunker starts each conversation with its everyday tools and loads the others by area when it needs them: fixing runs, Stream,
            Lake delivery and engines, schedules, alerts, search jobs, migrations, benchmarks and settings. Opening an area&apos;s page loads
            it too, and a loaded area stays for the rest of the conversation. That keeps each message small (about 12,700 characters of tools
            instead of about 40,000). Long field descriptions are cut to a sentence; Chunker reads the whole text with its help tool when it
            needs it. AI clients outside Cribl get every tool in full.
          </li>
          <li>
            Nothing Chunker reads is lost (1.3.127). An answer longer than what Cribl keeps of a tool result (about 7,500 characters) is
            shortened by its structure, long texts first and then long lists, with a note on what was left out. Chunker reads the rest with
            <code>read_result</code>, by path, filter or page. When it loads an area of tools and then stops without asking you anything, the
            app tells it to carry on, once.
          </li>
          <li>Chunker looks things up on its own, several at once when it needs to. Its answer appears as it writes it.</li>
          <li>
            Anything that changes something is shown as a card with exactly what will happen. It runs only when you choose{' '}
            <strong>Approve</strong>, and it runs exactly what the card shows. If Chunker changes anything, a new card appears. Chunker can&apos;t
            approve his own change, and text inside runs, logs or search results can&apos;t make him.
          </li>
          <li>Chunker knows the page you&apos;re on: the run and tab you have open, or your New run draft.</li>
          <li>Each lookup and each finished change has <strong>Open</strong> links to the run, Schedules, Templates or Settings.</li>
          <li>
            For one message Chunker takes up to 12 steps, then the app stops and asks you to say &quot;go on&quot;. Writing a new message
            while a card is open leaves that change undone.
          </li>
          <li>
            Chunker uses Cribl&apos;s native tool calling. Where Cribl refuses it, the app switches on its own to the older way, where Chunker
            asks for tools in his text.
          </li>
          <li>Chunker cannot delete runs, datasets, caches or schedules, or change Usage Group limits; those stay on their own pages.</li>
        </ul>
        <h3>Claude, Cursor and other AI clients</h3>
        <p>
          The same tools are available to AI clients outside Cribl through the app&apos;s agent endpoint,{' '}
          <code>/api/v1/a/chunker/endpoints/agent</code>.
        </p>
        <ul>
          <li><code>GET</code> lists the tools in MCP shape.</li>
          <li><code>POST {'{"tool": "...", "args": {...}}'}</code> runs one.</li>
          <li>Changes return <code>needs_confirmation</code> first and run only when called again with <code>confirm: true</code>.</li>
        </ul>
        <p>
          Install the Chunker skill in your AI client, for example in <code>~/.claude/skills/chunker/SKILL.md</code> for Claude
          Code. It tells the client how to authenticate with a Cribl API token, which tools exist, and to ask you before every change. It works
          alongside the Cribl MCP server, which the client can use to explore data first.
        </p>
        <p>
          <Button size="sm" variant="secondary" onClick={() => void copySkill()}>Copy the skill</Button>{' '}
          <Button size="sm" variant="tertiary" onClick={downloadSkill}>Download SKILL.md</Button>
        </p>

        <h3>Lakehouse engine sizing</h3>
        <p>
          An engine&apos;s size is the raw data it takes in per day, from Nano (75 GB) to 2X-Large (9.6 TB). A backfill or migration counts as
          ingest while it runs, on top of any data that keeps arriving. The app spreads the run&apos;s estimated data over its expected duration
          and recommends the smallest size with 25% headroom. Loads shorter than 6 hours are averaged over 6 hours, on the assumption that an engine evens out a short burst. When New run creates an engine, and under <strong>Datasets → New engine</strong>,
          the sizing guide shows every size and the recommendation. Fewer parallel searches at a time spreads a big migration out, so it fits a smaller
          engine. Engines are billed by size plus storage until you delete them in Cribl Search; the app never deletes or resizes them.
        </p>

        <h2>Settings reference</h2>
        <ul>
          <li><strong>Server status check interval.</strong> Seconds between checks inside each one-minute engine tick. Lower is faster but uses more of the app&apos;s API budget.</li>
          <li><strong>Parallel searches at a time (default and maximum).</strong> How many chunk searches one run keeps going. Each run has its own; several runs add up.</li>
          <li><strong>Automatic retries per chunk.</strong> How many times a failed chunk is tried again, with a growing delay.</li>
          <li><strong>Cancel a chunk after.</strong> Minutes before a chunk search that hasn&apos;t finished is canceled (60 by default, up to 24 hours).</li>
          <li><strong>Row limit to watch for.</strong> A chunk returning at least this many rows may be incomplete. New runs use the Usage Group&apos;s results limit when Cribl reports one.</li>
          <li><strong>Run order.</strong> New runs search the newest chunk first (since 1.3.68), so recent data arrives first; Expert mode&apos;s Run order can switch to oldest first. Run again keeps the order of the run it copies.</li>
          <li><strong>Maximum chunks per run.</strong> Every chunk is a Cribl Search job, and Cribl Search keeps only its newest jobs (the Search history job limit, 1,000 by default, under Cribl Search&apos;s Settings › Search › Limits). A run with more chunks would push its own first jobs, and everyone else&apos;s, out of Search history. So by default a run stays a margin (10%) under that limit: 900 chunks when Cribl keeps 1,000. The app reads the limit each time it opens. Change the margin, or choose a fixed number (up to 5,000); raise Cribl&apos;s limit to allow longer runs.</li>
          <li><strong>Time zone.</strong> Local or UTC for new runs.</li>
          <li><strong>Default Worker Group.</strong> Where Direct to Stream sends, and the first Stream destination of a new Lake cache run, unless you choose another.</li>
          <li><strong>Lake ID, dataset retention and operator.</strong> Where Lake caches are created, how long Lake keeps them as a safety net, and the operator that saves results (<code>{'{dataset}'}</code> is replaced with the cache name).</li>
        </ul>

        <h2>Permissions</h2>
        <p>
          The app&apos;s policies list every Cribl API path it uses; an admin approves them when installing. Runs search as the app,
          not as you, so a run can only do what those policies allow. Exports and sends also need Search runtime permissions
          (export to Lake or Search, send to a Worker Group or URL). Creating a Lakehouse engine or dataset, deleting datasets and
          Dataset Intelligence each need their own grants. Routing to Stream Destinations reads each group&apos;s Sources, Destinations, the list of Pipelines,
          Routes, Git status and the files changed since its deployed version. It writes only the app&apos;s own objects (<code>chunker_*</code>): the
          run&apos;s Route, its Output Router and Cribl Lake Destinations, plus a new Lake dataset when you name one and the Cribl HTTP Source when you
          asked to turn it on. It commits and deploys only when you press <em>Commit and deploy</em> after reviewing the diff, with grants for <code>version/diff</code>, <code>version/commit</code> and the group deploy; the engine never calls them. Cribl policies can&apos;t limit a grant to an id prefix, so the Destinations grant covers the whole
          group; the app&apos;s code refuses to change any Destination it didn&apos;t create. Alerts to notification targets need the grants to list and create notification
          targets and to create saved searches and their notifications. Stream Replay lists, reads and saves Collectors
          (<code>/m/&lt;group&gt;/lib/jobs</code>; it writes only <code>chunker_*</code> ones, never with credentials), runs, reads
          and cancels Collector jobs (<code>/m/&lt;group&gt;/jobs</code>), and commits and deploys the Collector it saved. The Stream capacity
          card reads the Workers list and queries the
          workspace&apos;s metrics (<code>/master/workers</code>, <code>/system/metrics/query</code>; the query is a POST but changes
          nothing). It changes a Worker Group&apos;s size only for <em>Scale up for this run</em>
          (<code>PATCH /products/stream/groups/&lt;group&gt;</code>), and reads the group&apos;s job limits and running jobs
          (<code>/m/&lt;group&gt;/system/job-limits</code>, <code>/m/&lt;group&gt;/jobs</code>) for the task slots. If one is missing, the chunk or step fails and its error
          names the grant.
          Lakehouse engine sizes are {ENGINE_SIZES.join(', ')}; engines are billed by size until you delete them.
        </p>

        <h2>Common questions</h2>
        <h3>Can I run more than one run at once?</h3>
        <p>
          Yes. Start another run while one is going and both run side by side, each with its own parallel searches at a time. If Cribl Search
          limits new searches, chunks wait and try again (they show Throttled) without using up a retry.
        </p>
        <h3>Can I pause a run?</h3>
        <p>
          Yes. Choose <em>Pause</em> on the run. Chunks already running finish; no new ones start until you choose <em>Resume</em>.
          Nothing is canceled, so nothing is written twice.
        </p>
        <h3>Can I send several datasets to one destination?</h3>
        <p>Yes. Pick them all in the Datasets field of New run. One run reads them together and sends everything to the same place.</p>
        <h3>Can I have more than one schedule?</h3>
        <p>Yes, as many as you need, each with its own query, datasets, destination and cadence. They are listed on the Schedules page.</p>
        <h3>Why don&apos;t my run&apos;s searches show in Cribl Search History?</h3>
        <p>
          Runs search as the app, so History lists their jobs under All History (not My History), with the user
          <code> chunker</code> and the display name &quot;unknown&quot;. Cribl takes both from the token that starts the search,
          and the app can&apos;t change them there. The app&apos;s Search jobs page and Export results show the person who created the run as the Owner, and Started from names the run; a job whose run was deleted shows <em>This app (server-side)</em>.
        </p>
        <h3>Why does Open in Cribl Search open a new tab?</h3>
        <p>Cribl&apos;s pages refuse to be shown inside another page, so jobs open in the app&apos;s job viewer, and the Cribl page opens in a new tab.</p>
        <h3>Why can&apos;t a run start?</h3>
        <p>
          Runs need the server-side engine (Cribl 4.20 or later with backend functions). If it isn&apos;t available, a banner says why and
          New run won&apos;t start. Check again from Settings.
        </p>
        <h3>Why do export chunks show only 2 events in a search job?</h3>
        <p>With tee off, an export job holds only its write statistics. Leave <em>Keep the results in Cribl Search history</em> on to see the events.</p>

        <h2>Data stored by the app</h2>
        <p>
          Settings, runs (query, windows, chunk status, activity log), schedules, queued commands and each run&apos;s latest Diagnose slowness result are kept in the app's KV store. Search results
          are never stored by the app. Deleting a run removes it from the app only. Benchmarks are kept under <code>bench/</code>; their copies are <code>chunker_bench_*</code> datasets in your environment until you delete them.
         Whether each user has seen the Welcome page, and whether they want it at every start, is kept under their Cribl user ID.
        </p>
      </Prose>
      </div>
      <div className="span-3 doc-toc">
        <TableOfContents contentRef={article} />
      </div>
      </div>
    </>
  );
}
