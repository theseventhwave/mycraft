# Ideas & Feedback · Dry run 2 for [#19](https://github.com/theseventhwave/mycraft/issues/19)

**Option B is approved.** A child submits private feedback. An adult writes and approves a separate, public summary. All code stays in MyCraft. The private inbox repository holds only incoming issues.

This revises the [first dry run](https://github.com/theseventhwave/mycraft/blob/47d62dc/docs/feedback-design.md) after [review](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7674622938). Run `node --test tests/feedback.test.ts` on Node 24. The [submission model](../tests/feedback/model.ts), [board model](../tests/feedback/board.ts) and [tests](../tests/feedback.test.ts) run offline. They use synthetic requests, replies, approvals, releases and a simulated queue. No live API, credentials, game changes or workflow changes.

## Walk through it with a player

| Screen               | What the player sees and does                                                                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Ideas & Feedback** | From Home or Pause, choose **Share feedback**, **Ideas** or **What's new**. Anyone can browse. **Back** returns to the same menu.                                                    |
| **Share feedback**   | Choose **I have an idea**, **Something is broken** or **Something could be better**. For a bug, answer “What happened?” and “What did you expect?”                                   |
| **Before sending**   | “An adult will read this. Leave out your name, school and contact details.” Show the text, a character counter, the club code field, **Send** and **Discard**. No upload or sign-in. |
| **Sent for review**  | “Thanks! An adult will read your message. Some ideas may show up on the board.” No promise of an individual response.                                                                |
| **Ideas**            | “Blue flowers · Considering · We're trying out more colours for gardens.” Show approved summaries as text. No comments, profiles or links to GitHub.                                 |
| **What's new**       | Show the five most recently verified **Ready to play** cards by release date. Explain empty, offline and unavailable states separately.                                              |

Use the existing [menu and pause handling](../src/main.ts). Keep the world paused. Give inputs labels, generous touch targets and room above the iPad keyboard. Allow typing P, E and numbers. Escape returns one screen and restores focus. A pending response must never dismiss a save conflict, change the active world or recapture the pointer. A missing board or unavailable inbox must leave **Back**, normal play and saving usable.

Keep the code in memory for this tab only. Save the draft locally as the child types so it survives reload, separately from world saves, with a revision per draft. Show **Discard** and a shared-device warning. If storage fails, keep the current text in memory and explain that closing the page will lose it. An optional generated name and avatar stay on the device. Leave them out of the first prototype. No player identifiers, world files, seeds, screenshots or profiles in submissions. A shared code can be passed along. It grants no invitation rights or individual identity.

## What travels where

```text
MyCraft on Pages
  ├─ read board.json from Pages                       no code
  └─ send category, text and code to Vercel           only on Send
        └─ write category and text to one private GitHub inbox
              └─ adult rewrites, checks and approves a separate public issue
                    └─ public issue fields → GitHub Actions → board.json
```

The board publisher has no inbox access. The endpoint has no need to publish cards. There is no automatic conversion, transfer, mirroring or fallback to public issues.

## One private repository

Create an empty private inbox with Issues enabled. Limit membership to the adult reviewing the submissions. Leave Actions and unnecessary integrations off. Give only the production Vercel function an expiring fine-grained token selecting this repository with [Issues write](https://docs.github.com/en/rest/issues/issues#create-an-issue) and [Metadata read](https://docs.github.com/en/rest/repos/repos#get-a-repository). It can read and edit inbox issues. Neither the game nor the public board job gets this token.

Both GitHub calls use a fixed `https://api.github.com` origin, the configured owner and name, and [`redirect: 'error'`](https://developer.mozilla.org/en-US/docs/Web/API/Response/redirected) before dispatch. Even a rename within GitHub must stop the request. A check on the final URL would come too late.

1. GET repository metadata without sending player text. Match the configured numeric repository and owner IDs and the full name. Require private visibility, an unarchived repository and Issues enabled.
2. POST once to that repository's issues endpoint. Send a category-only title and literal text. Accept only HTTP 201 with a positive integer issue number. Return a short result to the game. Keep the number and provider response private.

Checking privacy and writing are separate operations. Stop writes before changing settings, and keep the inbox private throughout its lifetime. Making it public later could expose earlier messages. Check email notification copies, actual deletion and retention with synthetic text. Closing an issue leaves it available.

## Sending one message

Use one [Vercel Node function](https://vercel.com/docs/functions/runtimes/node-js) under a dedicated [project root](https://vercel.com/docs/monorepos) such as `feedback-service/` in this repo. Keep the current Vite build and Pages URL. Separate input parsing, the GitHub operation and short public responses. No additional framework or database.

```text
on Send:
    if already sending or empty, ignore
    freeze this draft revision and disable Send
    POST once with a timeout
    if acknowledged, show Sent for review and clear only that revision
    if declined or offline, keep text and offer an explicit retry
    if outcome unknown, keep text and warn that retry could send a duplicate
    re-enable Send, even after leaving the screen

on POST /api/feedback:
    check size, origin, club code and input fields
    verify the fixed private repository
    attempt one write and classify its receipt
```

| Outcome                                                                                       | Message and behaviour                                                              |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Confirmed                                                                                     | **Sent for review**. Clear only the submitted draft revision.                      |
| Wrong code or bad fields                                                                      | Explain which input to check. Keep the draft.                                      |
| Metadata failure or definite refusal such as 401, 403 or 422                                  | “Your message wasn't sent. Please try again later.” Keep the draft.                |
| Known rate limit (429)                                                                        | “Please wait a little before trying again.” Keep the draft.                        |
| Timeout during the write, lost browser response, server failure or incomplete success receipt | “We couldn't tell if it arrived. Sending again might make a copy.” Keep the draft. |

Never retry automatically. A failed metadata check cannot have sent the message. A transport error after starting the POST can be ambiguous, including a redirect error that looks like a network failure. The Send button prevents repeated taps during a submission. An adult can combine duplicates from separate tabs or manual retries.

- The browser uses the production endpoint over HTTPS, no cookies, no referrer and no URL parameters. OPTIONS handles preflight. Return a single allowed origin, `https://theseventhwave.github.io`, with `Vary: Origin` and `Cache-Control: no-store`. Origin includes other sites under this host. Treat it as a browser restriction. The server checks the club code separately. A draft saved under this Pages origin may also be readable by other apps on the same origin. Prefer [per-tab session storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage) with a clear notice that closing the tab discards the draft. Confirm that trade-off on a shared iPad.
- Require JSON and limit the incoming stream to 4,096 bytes before parsing, even without a length header. Only `code`, `category` (idea, bug or change), `description` (1–400 Unicode characters) and, for bugs only, `expected` (1–200). Trim blank text, reject controls except line feeds, and reject unexpected keys. Never log bodies, credentials or raw provider errors. Render text with `textContent`. Use literal, indented text in GitHub to avoid rendering markup. Test mentions and links during the live trial.

## Approve exactly what children will see

1. Triage the inbox privately. Delete sensitive text promptly and discard originals after review. Never move a private issue to MyCraft. Write a fresh summary without names, contact details, usernames, links or identifying information.
2. Use an owner-created public MyCraft issue. **Everything written in that issue is public immediately.** Add the `player-visible` label and one dedicated line between exactly two markers.
3. In the proposed **Approve card** GitHub action, enter the issue number and paste the exact reviewed line. Only the owner can approve. A stale copy fails if the issue changed while the action waited. No game code edit is needed.

```text
<!-- player-card -->
considering | Blue flowers | Grow blue flowers in your garden.
<!-- player-card -->
```

Use exactly three slots in order. The status is one of `idea`, `considering`, `planned`, `building` or `ready`. Limit the title to 60 characters and the summary to 180. Reject extra separators, empty slots, controls, multiple lines and the previous JSON format, including duplicate keys. Strip only outer whitespace before comparing the whole line. Render the fields as plain text.

**Approval is independent of visibility.** A trusted [manual action](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#workflow_dispatch) on `master` checks the [actor's numeric ID](https://docs.github.com/en/actions/reference/workflows-and-actions/contexts) against the owner and accepts only a first attempt. A new approval needs a fresh dispatch. Read the issue from the fixed public repo under the lock. Store the reviewed line keyed by GitHub's immutable issue ID. The opener's ID alone never approves an edit. Issue events have no authority to write approvals.

```text
for each public issue:
    skip pull requests, non-owner issues and issues missing player-visible
    read one well-formed card line
    omit unless it matches the owner's stored line for this issue ID
    if status is ready and release evidence for this exact line is missing:
        show Building and omit the release date
    emit only issue number, title, summary, status and any verified release date
```

Changing a player field hides the edited card on refresh until approval. Changing a comment or surrounding notes has no effect. Unlabelling hides the card on the next successful refresh. Restoring the exact approved line and label can show that same version again. Reapproval replaces the prior line. An owner can also revoke approval by issue ID, so restoring the label alone will no longer bring it back. Public copies and cached data cannot be recalled.

## Keep game releases manual

Keep one authoritative record in a dedicated state branch. It holds the pause flag, current approvals, and a pointer to an immutable game snapshot with its build ID, file hashes and verified release entries. Each release entry binds an issue ID, exact ready line and date. Approvals survive rollbacks. Release dates come only from the selected snapshot. To verify a corrected ready card for an existing release, recheck the exact active build and create an updated snapshot manifest pointing to the same game bytes. Use an atomic commit with the expected branch head and abort on conflicts. Only the trusted manual paths can write this record.

**Build identity.** Generate a unique build ID once during the manual build. Embed it in the game bundle and `build.txt`. Copy it into `board.json` alongside the separate schema version. Opening the board checks it against the running bundle, including after rollback. On mismatch, withhold the cards and offer “The game version changed. Save and reopen to see the latest ideas.” Never force a reload. A missing build ID or invalid feed shows an unavailable state.

**Two scheduling rules.** Keep the [existing manual release](../.github/workflows/pages.yml) separate from automatic refreshes. Use an outer workflow group only for board refreshes so a burst of edits leaves one pending refresh. Manual releases and owner approvals bypass this group. All three paths then acquire the same inner Pages lock for the complete operation, including verification and state changes.

```yaml
# Proposed shared lock only. The current Pages workflow is unchanged.
concurrency:
  group: pages
  queue: max
```

Use a shared reusable workflow under this lock. Remove the old single-slot Pages lock when switching all writers together. GitHub's [default queue replaces pending work](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency). The proposed queue keeps up to 100 pending entries. Do not enable cancellation of running jobs. Alert on failed or cancelled jobs and allow manual repair. Only refreshes can be combined. Never combine approvals or releases.

| Work under the lock  | Required result                                                                                                                                                                                                                                                                                                       |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Approve              | Confirm actor, current issue and exact line. Update only approvals. Request a refresh after releasing the lock.                                                                                                                                                                                                       |
| Release or roll back | Persist the pause **before** changing Pages. Deploy the selected game without unverified ready claims. Verify the live build, hashes and ready entries. Atomically activate that snapshot and clear the pause. Request a fresh board. Failure leaves the pause in place until the live build is verified or restored. |
| Refresh              | Read current state after acquiring the lock. If paused, deploy nothing, even if the previous snapshot still verifies. Check the active snapshot and load a complete current issue listing. Copy only the approved game files, replace `board.json`, then deploy. Never rebuild from the current branch.               |

Use [issue events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#issues) for edits, labels, removal, deletion and transfer. Include open and closed issues, follow pagination, [exclude pull requests](https://docs.github.com/en/rest/issues/issues#list-repository-issues) and abort on partial reads. Treat event text and manual inputs as [untrusted data](https://docs.github.com/en/actions/concepts/security/script-injections). Never interpolate them into shell commands. Keep the issue reader read-only and scope [Pages deployment permissions](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) to the deployment job.

The model simulates the lock, approval comparison, interrupted release, immutable file copy and client decision. It combines pending refreshes into a single request. On GitHub, a waiting outer workflow may cause an extra refresh, which must also read the latest state. It trusts the supplied actor, firewall result, verified file contents and release dates. It does not implement a GitHub runner, persistence, hash verification, live Pages checks or browser storage. The release test deliberately discards the runner between pausing and activating, then tries to publish the older game from a new runner.

## Cost and controls

At the time of this dry run, [Vercel Hobby](https://vercel.com/docs/plans/hobby) lists one million included function invocations and four active CPU hours per month. [WAF rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) lists one rule per Hobby project, fixed windows and one million included allowed requests. These are plan allowances. Check the existing account's remaining usage before inviting players. For scale, ten players sending five messages a day for 30 days would make 1,500 POSTs, plus preflights and any retries. Each successful POST uses two GitHub calls. Board reads use Pages only.

- Start with a proposed limit of 10 POST attempts per IP per minute across this endpoint, including wrong codes. Kids sharing Wi-Fi share this allowance. A fixed window can allow bursts. Exclude OPTIONS. A browser may see an opaque network failure if a firewall response lacks CORS headers. Preserve the draft and use the uncertain message in that case. Do not build a separate IP database.
- Use production-only [Vercel secrets](https://vercel.com/docs/environment-variables/sensitive-environment-variables) for the code and token. No client prefix, shared variables, preview secrets or deployment logs containing input. Use [Standard Protection](https://vercel.com/docs/deployment-protection) on non-production URLs. Providers still process network metadata. Check actual logs and integrations with dummy data.
- **Rotate.** Change the secret and [redeploy](https://vercel.com/docs/environment-variables). Verify that the old code fails, old deployment URLs are inaccessible and the new code works. Revoke replaced tokens. Avoid rolling back to deployments holding stale credentials.
- **Stop.** Block submissions at the firewall and revoke the GitHub token if compromised. Disable the endpoint in production and redeploy. Check that the game, board and local saves still work.

## Before enabling it for kids

| Trial with synthetic data only | Evidence required                                                                                                                                                                                       |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Selected inbox and credential  | Verify exact granted permissions, one private item for a good submission and no writes for wrong code, public destination, oversize input or throttling. Check notification copies and actual deletion. |
| Privacy                        | Use a unique dummy string in the private body. Check signed-out access, public issues, board JSON, logs and build output. Only a separately written, approved summary should appear.                    |
| Browser                        | Desktop and physical iPad with touch and trackpad. Test keyboard focus, reload, storage denial, duplicate taps, offline retry, leaving during send and a save conflict.                                 |
| Publishing                     | With unreleased changes on master, change a card, remove its label and roll back a release. Compare file hashes. Interrupt a release and verify that a card edit cannot resurrect an older build.       |
| Operations                     | Verify actual Vercel usage and throttling, code rotation, emergency shutdown and access to older deployment URLs.                                                                                       |

**Review request.** Recheck the [six findings](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7674622938) against the private repository design. Try a stale approval, a redirect on either request, a refusal with an unreadable body, or an interrupted release with a waiting board update. Flag any simpler approach that preserves the same safeguards. Post findings on [issue #19](https://github.com/theseventhwave/mycraft/issues/19).
