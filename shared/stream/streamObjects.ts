// Stream objects the app made (1.3.93): its Collectors, Event Breaker rulesets, Routes, Output Routers
// and Cribl Lake Destinations (all chunker_*), with a small record of each, cleanup rules, and a
// cleanup that commits and deploys only the app's own files.
//
//   record   KV streamobj/<group>/<kind>/<id>: when the app first saw it, the runs that used it (newest
//            first), whether to keep it, and a hash of it as first seen (to tell an edit made in Stream)
//   rules    Settings: per type keep, after the run, or after N days unused (default 7 days unused,
//            Routes and Destinations kept: runs already remove their own)
//   cleanup  per Worker Group: delete the chosen objects, commit only their files, deploy that commit.
//            Cribl commits whole files and deploys whole versions, so it waits on hold, writing nothing,
//            while one of those files has someone else's uncommitted change, or the group has commits
//            not yet deployed (a deploy would make them live too).
//   undo     KV streamobj-undo/...: a copy of each removed Collector, ruleset or Destination for
//            UNDO_DAYS; Put back saves it again and commits and deploys the same way.
//   sweep    the backend, every 10 minutes, one group at a time: due objects, when Settings allow it
//            (on press only by default; automatic; or automatic within quiet hours, UTC).
//
// Pure except readGroup, cleanupGroup, restoreObject, noteObjects and sweepStreamObjects.
//
// 1.3.146: the code is in four parts, each importing only the ones before it: streamObjModel (types,
// settings, records, inventory, CSV), streamObjCleanup (cleanup, commit, put back), streamObjSweep (loading,
// approvals, the sweep) and streamMap (the map). Import from this file.
export * from './streamObjModel.js';
export * from './streamObjCleanup.js';
export * from './streamObjSweep.js';
export * from './streamMap.js';
