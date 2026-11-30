#!/usr/bin/env node
/**
 * Create the TeamCast SharePoint list and its columns via Microsoft Graph.
 *
 * Usage:
 *   GRAPH_TOKEN='<delegated token with Sites.ReadWrite.All>' \
 *     node scripts/create-list.mjs --site-id '<siteId>' [--list TeamCast] [--dry-run]
 *
 * The token is read from the environment only. Never commit it or paste it into
 * an issue; use Graph Explorer or a device-code flow and let it expire.
 */

const GRAPH = 'https://graph.microsoft.com/v1.0';

const args = process.argv.slice(2);
const flag = (name) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 ? args[index + 1] : undefined;
};

const token = process.env.GRAPH_TOKEN;
const siteId = flag('site-id') ?? process.env.GRAPH_SITE_ID;
const listName = flag('list') ?? 'TeamCast';
const dryRun = args.includes('--dry-run');

const columns = [
  {
    name: 'MemberUPN',
    description: 'Member UPN or email (lowercase)',
    text: {},
  },
  {
    name: 'MemberName',
    description: 'Display name',
    text: {},
  },
  {
    name: 'Date',
    description: 'Workday, ISO YYYY-MM-DD',
    text: {},
  },
  {
    name: 'Code',
    description: 'O office / H home / B trip / N holiday / P leave',
    choice: { choices: ['O', 'H', 'B', 'N', 'P'], allowTextEntry: false },
  },
  {
    name: 'Location',
    description: 'Business trip location (B only)',
    text: {},
  },
  {
    name: 'LeaveType',
    description: 'annual / sick / other (P only)',
    choice: { choices: ['annual', 'sick', 'other'], allowTextEntry: false },
  },
  {
    name: 'Note',
    description: 'Free-text note',
    text: { allowMultipleLines: true },
  },
];

function fail(message, detail) {
  console.error(`\n✖ ${message}`);
  if (detail) console.error(detail);
  process.exit(1);
}

if (!dryRun && !token) {
  fail(
    'GRAPH_TOKEN is required.',
    'Get a short-lived delegated token with Sites.ReadWrite.All (Graph Explorer), then:\n' +
      "  GRAPH_TOKEN='eyJ...' node scripts/create-list.mjs --site-id '<siteId>'",
  );
}
if (!siteId) fail('--site-id is required (see docs/M365-SETUP.md step 2).');

const payload = {
  displayName: listName,
  description: 'TeamCast — team attendance forecast',
  list: { template: 'genericList' },
  columns,
};

async function graph(path, init = {}) {
  const response = await fetch(`${GRAPH}${path}`, {
    ...init,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...(init.headers ?? {}),
    },
  });
  const text = await response.text();
  let body = null;
  try {
    body = text ? JSON.parse(text) : null;
  } catch {
    body = text;
  }
  return { response, body };
}

async function main() {
  console.log(`\nTeamCast list setup — site ${siteId}, list "${listName}"\n`);

  if (dryRun) {
    console.log('Dry run. Payload that would be sent:\n');
    console.log(JSON.stringify(payload, null, 2));
    return;
  }

  const existing = await graph(
    `/sites/${siteId}/lists/${encodeURIComponent(listName)}?$select=id,displayName`,
  );
  if (existing.response.ok) {
    console.log(`✔ List already exists: ${existing.body.displayName} (${existing.body.id})`);
    console.log('  Nothing to create. Check the columns in SharePoint if something is missing.');
    return;
  }
  if (existing.response.status !== 404) {
    fail(
      `Could not check the list (HTTP ${existing.response.status}).`,
      existing.body?.error?.message,
    );
  }

  console.log('• Creating list and columns…');
  const created = await graph(`/sites/${siteId}/lists`, {
    method: 'POST',
    body: JSON.stringify(payload),
  });
  if (!created.response.ok) {
    fail(
      `List creation failed (HTTP ${created.response.status}).`,
      created.body?.error?.message ?? JSON.stringify(created.body),
    );
  }

  console.log(`✔ Created list "${created.body.displayName}"`);
  console.log(`  List id: ${created.body.id}`);
  console.log('\nNext:');
  console.log('  1. SharePoint → List settings → Indexed columns: index Date and MemberUPN.');
  console.log('  2. Put siteId/clientId/tenantId into config.js (public identifiers only).');
  console.log('  3. Open TeamCast and sign in. See docs/M365-SETUP.md for details.\n');
}

main().catch((error) => fail('Unexpected error.', error.stack ?? String(error)));
