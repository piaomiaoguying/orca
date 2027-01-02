#!/usr/bin/env node
// Precheck for the "上游同步看门狗" Orca automation. Exits 0 only when the day's Fork Upstream
// Sync run needs a human, so the agent (and the phone notification it raises) stays quiet
// otherwise. Writes what it found to ~/.cache so the automation prompt never re-queries GitHub.
import { execFileSync } from 'node:child_process'
import { mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'

const REPO = 'piaomiaoguying/orca'
const WORKFLOW = 'fork-upstream-sync.yml'
const STATE_DIR = path.join(homedir(), '.cache', 'orca-upstream-sync')
const STATE_FILE = path.join(STATE_DIR, 'state.json')

function gh(...args) {
  return execFileSync('gh', args, {
    encoding: 'utf8',
    env: { ...process.env, GH_REPO: REPO },
    stdio: ['ignore', 'pipe', 'pipe']
  })
}

function readJson(...args) {
  try {
    return JSON.parse(gh(...args))
  } catch {
    return null
  }
}

const runs =
  readJson(
    'run',
    'list',
    '--workflow',
    WORKFLOW,
    '--limit',
    '10',
    '--json',
    'databaseId,displayTitle,headBranch,event,status,conclusion,updatedAt,url'
  ) ?? []
const latest = runs.find((run) => run.status === 'completed')

const openSyncPulls =
  readJson(
    'pr',
    'list',
    '--state',
    'open',
    '--limit',
    '20',
    '--json',
    'number,title,isDraft,url,headRefName'
  )?.filter((pr) => pr.headRefName.startsWith('sync/upstream-')) ?? []

const needsAttention =
  !latest || latest.conclusion !== 'success' || openSyncPulls.some((pr) => pr.isDraft)

const state = {
  checkedAt: new Date().toISOString(),
  repo: REPO,
  latestRun: latest ?? null,
  openSyncPulls,
  needsAttention
}

mkdirSync(STATE_DIR, { recursive: true })
writeFileSync(STATE_FILE, `${JSON.stringify(state, null, 2)}\n`)

const reason = !latest
  ? 'Fork Upstream Sync has no completed run yet'
  : latest.conclusion !== 'success'
    ? `the latest run concluded "${latest.conclusion}"`
    : openSyncPulls.some((pr) => pr.isDraft)
      ? `${openSyncPulls.filter((pr) => pr.isDraft).length} sync pull request(s) are still drafts`
      : 'the latest sync merged cleanly'

process.stderr.write(`upstream-sync precheck: ${reason}\n`)
process.exitCode = needsAttention ? 0 : 1
