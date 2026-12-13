# Ideas & Feedback · Dry run for [#19](https://github.com/theseventhwave/mycraft/issues/19)

**Decision for review.** A child sends private text. An adult writes a separate public summary. Choose one of the two private inboxes below after review. The game, public board and moderation steps are identical for both.

This branch contains a [test-only model](../tests/feedback/model.ts) and [synthetic examples](../tests/feedback.test.ts). No live route, credentials, account changes or deployment. Run `node --test tests/feedback.test.ts` on Node 24. A read-only GitHub schema query confirmed the Project fields and draft input and response names. The model uses fake replies for GitHub and the rate limiter. It exercises the decisions at those boundaries. A real service trial still needs to verify them.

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

## The two inbox choices

MyCraft belongs to a personal GitHub account. [GitHub's token guide](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/managing-your-personal-access-tokens) lists access to user-owned Projects as a gap for fine-grained tokens. A fixed destination prevents the caller from selecting another target. It cannot narrow the power of a stolen credential.

|                           | A · Private GitHub Project                                                                                                                                                                                                                                                                                                      | B · Private inbox repository                                                                                                                                                                                                                                         |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Setup                     | Owner creates a [private Project](https://docs.github.com/en/issues/planning-and-tracking-with-projects/managing-your-project/managing-visibility-of-your-projects) and [links it to MyCraft](https://docs.github.com/en/issues/planning-and-tracking-with-projects/managing-your-project/adding-your-project-to-a-repository). | Owner creates one empty private repository with Issues enabled. Keep Actions, integrations and extra collaborators off. All application code stays in MyCraft.                                                                                                       |
| Credential                | Expiring classic token with only [`project` scope](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/scopes-for-oauth-apps). Read/write permission extends to other accessible Projects.                                                                                                                           | Expiring fine-grained token selecting only this repository, [Issues write](https://docs.github.com/en/rest/issues/issues#create-an-issue) and [Metadata read](https://docs.github.com/en/rest/repos/repos#get-a-repository). It can also read and edit inbox issues. |
| Check before sending text | Query the pinned Project node. Match the owner's user ID and Project ID. Require private, open and writable.                                                                                                                                                                                                                    | Read the configured repository. Match immutable ID and full name. Require private visibility, Issues enabled and no archival. Refuse redirects.                                                                                                                      |
| Write and acknowledge     | [`addProjectV2DraftIssue`](https://docs.github.com/en/graphql/reference/projects#addprojectv2draftissue) with variables. Require HTTP 200, no GraphQL errors and a returned item ID.                                                                                                                                            | POST one private issue. Require HTTP 201 with a positive issue number. Review notification settings because issue email can copy the text.                                                                                                                           |
| Trade-off                 | One fewer repository to manage. Wider credential access.                                                                                                                                                                                                                                                                        | Better isolation. One extra inbox to maintain and check for notifications.                                                                                                                                                                                           |

Select **one** implementation after review. Neither option is write-only. A privacy check and write are separate operations. Keep the inbox private throughout its lifetime, restrict readers to the reviewing adult, and stop writes before any settings change. Making it public later could expose past messages. Verify deletion, notifications and provider retention with synthetic text first. Archiving or closing alone leaves content available.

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
    reject when disabled, over limit or missing required settings
    check origin, media type, actual body bytes, code, keys and text
    confirm the configured private destination without sending player text
    send one write, with a category-only title and literal text body
    confirm only a complete GitHub receipt
```

- The browser uses the production endpoint over HTTPS, no cookies, no referrer and no URL parameters. OPTIONS handles preflight. Return a single allowed origin, `https://theseventhwave.github.io`, with `Vary: Origin` and `Cache-Control: no-store`. Origin includes other sites under this host. Treat it as a browser restriction. The server checks the club code separately. A draft saved under this Pages origin may also be readable by other apps on the same origin. Prefer [per-tab session storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage) with a clear notice that closing the tab discards the draft. Confirm that trade-off on a shared iPad.
- Require JSON and limit the incoming stream to 4,096 bytes before parsing, even without a length header. Only `code`, `category` (idea, bug or change), `description` (1–400 Unicode characters) and, for bugs only, `expected` (1–200). Trim blank text, reject controls except line feeds, and reject unexpected keys. Never log bodies, credentials or raw provider errors. Render text with `textContent`. Use literal, indented text in GitHub to avoid rendering markup. Test mentions and links during the live trial.
- A disabled endpoint, missing permission or failed visibility check keeps the message on the device. A lost response after writing is ambiguous. Show “We couldn't tell if it arrived. Your draft is still here.” A simultaneous double tap sends once per form. Multiple tabs, devices and manual retries can still duplicate. An adult can combine duplicates. No automatic retry or claim of exactly-once delivery.

## From the adult's inbox to the board

1. Read the private message. Discard sensitive content promptly. Combine duplicates privately. Remove the original after triage. Never move the original to a public issue or paste it into a public discussion, even temporarily.
2. Write a fresh summary in an owner-created public MyCraft issue. **Everything in that issue is public immediately.** Only the in-game display is gated by the label. Use an issue template with exactly two markers around a dedicated JSON object. The issue title, comments and other body text stay off the board.
3. Read the summary as a child would. Check for names, usernames, links, locations and identifying details. Add `player-visible` last. To make a substantial rewrite, remove the label, wait for removal, edit and approve again.

```text
<!-- player-card -->
{"title":"Blue flowers","summary":"Grow blue flowers in your garden.","status":"considering"}
<!-- player-card -->
```

Allow only title (60 characters), summary (180) and one status. Map `idea`, `considering`, `planned`, `building` and `ready` to **New idea**, **Considering**, **Planned**, **Building** and **Ready to play**. The label alone cannot make something ready. The verified game snapshot must also list this issue with its release date. Otherwise show **Building**. Closing an issue or merging a PR never proves a release. A rollback restores the previous list.

### Keep game releases manual

The [current Pages workflow](../.github/workflows/pages.yml) builds `master` only on manual dispatch. A board refresh must never rebuild today's `master`. For example, the merged water changes and the last deployed game can be different.

- **Manual game release.** Serialize both paths under the same Pages deployment lock. Before replacing the game, mark board refreshes paused. Save a game-only snapshot of the approved `dist` with file hashes in a dedicated release branch. Only the release job writes it. Deploy, verify the live game, then mark this snapshot active with its verified issue numbers and dates. A failed or interrupted release leaves board deployment paused until the live files and snapshot agree. Keep the prior snapshot for rollback.
- **Board refresh.** On relevant [issue events](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#issues) including edits, label removal, deletion and transfer, or manual repair, re-read the full public issue list under the lock. Include open and closed issues, follow pagination and [exclude pull requests](https://docs.github.com/en/rest/issues/issues#list-repository-issues). Require the configured owner ID, exact label and valid fields. Drop malformed cards. Abort on incomplete listings. Treat issue content as [untrusted data](https://docs.github.com/en/actions/concepts/security/script-injections). Never put it into shell commands or execute code from a submission.
- Read the active snapshot and verify its hashes. If paused, missing or inconsistent, skip deployment and report the failure. Replace only `board.json` in a copy. Use a separate [Pages deployment job](https://docs.github.com/en/pages/getting-started-with-github-pages/using-custom-workflows-with-github-pages) with minimal permissions. Give the issue reader no write rights. A refresh republishes the same game files. Coalesce pending board changes and reconcile after release so no update depends on event order.
- **Removal.** Rebuild the whole list on unlabelling. Refresh on opening the board, validate the JSON and show an unavailable state on failure. Removal takes effect on the next successful refresh and cache expiry. Already public copies cannot be recalled. Never use the board as a first privacy filter.

If a player still has an older game open, prompt them to save and reopen before trying a newer release. Never force a reload. The model tests the board projection and file replacement. Snapshot storage, locks, release verification, events and real cache behaviour still need integration tests.

## Cost and controls

At the time of this dry run, [Vercel Hobby](https://vercel.com/docs/plans/hobby) lists one million included function invocations and four active CPU hours per month. [WAF rate limiting](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) lists one rule per Hobby project, fixed windows and one million included allowed requests. These are plan allowances. Check the existing account's remaining usage before inviting players. For scale, ten players sending five messages a day for 30 days would make 1,500 POSTs, plus preflights and any retries. Each successful POST uses two GitHub calls. Board reads use Pages only.

- Start with a proposed limit of 10 POST attempts per IP per minute across this endpoint, including wrong codes. Kids sharing Wi-Fi share this allowance. A fixed window can allow bursts. Exclude OPTIONS. Treat a firewall rejection without CORS headers like a failed request and keep the draft. Do not build a separate IP database.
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

**Review request.** Please compare the two credential choices, try to get unreviewed text onto the board in the isolated model, and challenge the failure and release cases. Post findings on [issue #19](https://github.com/theseventhwave/mycraft/issues/19). The inbox choice stays open until review.
