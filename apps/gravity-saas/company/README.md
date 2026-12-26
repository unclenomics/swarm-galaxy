# Company workspaces

The company app is a separate entry point under the SaaS preview. Its local
mode uses fictional accounts and a fresh SQLite file. The hosted entry point
requires Fly.io, PostgreSQL and Supabase Auth. Neither loads the daily board's
files, routes, credentials, or fixtures.

## Local review

From `apps/gravity-saas`:

```sh
python -m pip install -r company/requirements.txt
python -B -m company.app demo --db /absolute/scratch/new-company-demo.sqlite
```

Open `http://127.0.0.1:18766` and sign in as `owner@alder.example` or
`owner@birch.example` with the code shown in the page. Accept the owner
invitation, then add `owen@alder.example`, `vera@alder.example`, or
`riley@birch.example` as an operator or viewer. Use separate browser contexts
to keep two sign-ins open. A fresh demo requires a new file name.

Run `python -B -m unittest -v` for the route, invitation, role, logout,
cache-header, worker and SQLite restore checks. Set `TEST_GE_POSTGRES` to a
fresh disposable loopback PostgreSQL database named `ge027_*` to rerun the
same two-company isolation matrix against real Postgres. The matrix creates
fixture companies and accounts in that database.

## Hosted test setup

Use an existing, explicitly authorized test Fly app and dedicated Managed
Postgres database. The infrastructure owner must confirm the organization,
app, cluster and scope before any deployment. The Fly config is a template.
Copy it and replace the health check Host with the exact test app hostname.
Set the origin to the same HTTPS host with no trailing slash.

- Use a dedicated Supabase Auth project. Disable public signup and anonymous
  sign-in, enable email confirmation, configure SMTP and use `{{ .Token }}`
  in the Magic Link email template. The app uses email codes and requires a
  confirmed provider identity. The operator provisions verified test identities
  in Supabase. A company's owner controls its membership invitations in
  Gravity Engine. For a new recipient, the test operator first provisions the
  provider account after verifying the address through the approved onboarding
  process. The workspace invitation appears after the recipient signs in.
- Supply `DATABASE_URL`, `GE_COMPANY_ORIGIN`, `GE_COMPANY_SESSION_KEY`,
  `GE_SUPABASE_URL` and `GE_SUPABASE_KEY` as test app settings and secrets.
  Generate a separate random session key. Use the Supabase publishable key and
  the dedicated project's standard HTTPS URL. Keep credentials and provider
  tokens out of receipts. Clerk's backend SDK and Organizations offer another
  managed identity option. This module uses Supabase for identity and checks
  company membership itself on every request.
- From `apps/gravity-saas`, deploy with
  `fly deploy --app <verified-test-app> --config <rendered-config>`.
  The release command applies the schema. Check `/health` and both process
  groups. In the verified test app, run
  `python -m company.app provision "Alder Works" owner@example.test`
  for each test company, using addresses owned by the test team.
- In separate sessions, accept both owner invitations, invite teammates, and
  check role restrictions, file access, activity and completed file counts.
  A worker locks its next job and writes the result and activity in the same
  transaction. A failed transaction leaves the job pending for retry. Files
  are stored in PostgreSQL with their owning company. Browser responses use
  private, no-store, and there is no shared application cache.
- Verify a backup restore into a separate authorized test database or cluster.
  Fly Managed Postgres restore can create a separately billed cluster. Obtain
  that approval before running it. Point only an isolated test app at the
  restored database and give it a new session key. Confirm both companies can
  sign in again and check that memberships, files, activity, and completed
  jobs are present and private. Record application revision, deploy receipt,
  health checks, backup/restore IDs and the test results. The app backup
  contains company data and sessions but Supabase account recovery is separate.
  For a logical test backup, exclude session rows with
  `pg_dump --format=custom --exclude-table-data=sessions`. Test the dump using
  `pg_restore --exit-on-error` against a fresh database.

Supabase's [invite-only settings](https://supabase.com/docs/guides/auth/general-configuration),
[email sign-in instructions](https://supabase.com/docs/guides/auth/auth-email-passwordless),
and Fly's [deployment](https://fly.io/docs/reference/fly-launch/) and
[managed restore](https://docs.fly.io/flyctl/cmd/fly_mpg_restore/) references
describe the hosted prerequisites.

## Product setup

Open **Product setup** from the company workspace as an owner. Choose a code
or media-only template, configure the product, and use **Review** to check it
before saving. A workspace name groups products in the company. A campaign is
an optional label on one product. Machine bindings describe checkout paths for
the named machines. Validation checks settings and reports missing paths without
accessing machines, repositories, or destinations.

**Export portable settings** downloads a versioned JSON file. The portable
file carries relationships, kinds and slot counts. It replaces user-entered
names with generic labels and omits source refs and local bindings. To copy
to another company, sign in as its owner and import that file. The copy has its
own record. Re-exporting it before or after filling in private fields yields
the same portable structure. **Duplicate portable setup** uses the same format
inside the current company.
