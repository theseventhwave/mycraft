# Ideas & Feedback · Reviewed design for [#19](https://github.com/theseventhwave/mycraft/issues/19)

**Use two GitHub issue lists.** A child can send a message to the private inbox through Vercel. An adult writes a separate, public summary in MyCraft. The game reads those summaries straight from GitHub when a player opens the board.

This incorporates the [third review](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7675242446). The owner curates the board and marks releases manually. There is no board deployment, approval action, state branch or generated board file. Keep the existing [manual game release](../.github/workflows/pages.yml) unchanged.

```text
Share feedback  →  Vercel checks the submission  →  Private inbox issue
                                                         ↓
                                             Adult writes a fresh summary
                                                         ↓
Ideas and What's new  ←  Signed-out public read  ←  MyCraft issue
```

## What the kids see

From Home or Pause, open **Ideas & Feedback**. Anyone can browse **Ideas** and **What's new**. Only sending requires the club code. Play and local saves work independently of both services.

| Step     | Player experience                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose   | **I have an idea**, **Something is broken** or **Something could be better**.                                                               |
| Describe | For a bug, answer “What happened?” and “What did you expect?” Show a character counter.                                                     |
| Check    | “An adult will read this. Leave out your name, school and contact details.” Show the draft, club code, **Send** and **Discard**.            |
| Confirm  | After a private issue is created, show **Sent for review**. “Thanks! An adult will read your message. Some ideas may show up on the board.” |
| Browse   | For example, **Blue flowers · Planned** with “Grow blue flowers in your garden.” No links to GitHub, profiles or discussion.                |

Use the existing [menu handling](../src/main.ts). Keep the world paused. Support touch, mouse, trackpad and keyboard. Leave room for the iPad keyboard. Typing P, E or numbers must work in forms. Escape returns one screen. A late reply must never dismiss a save conflict, recapture the pointer or switch worlds.

## How an adult updates the board

1. Review private messages. Combine duplicates privately, delete sensitive submissions promptly and discard originals after triage. Never transfer a private issue or paste raw feedback into MyCraft. **Everything in the public issue is immediately public**, including text outside the card.
2. In a public MyCraft issue opened under the owner's account, add the block below. Use one line with a title (up to 60 characters), a single vertical bar and a summary (up to 180). Leave out names, contact information, links and usernames. The normal issue title and technical discussion stay off the game screen.
3. Add one status label and then `player-visible`. To update, edit the line or change the status. To withdraw, remove `player-visible`. For a longer rewrite, remove the label first.
4. After verifying the feature in the live game, change the status to `released` and close the issue. On rollback, remove `released`, set the appropriate status and reopen if needed.

```text
<!-- player-card -->
Blue flowers | Grow blue flowers in your garden.
<!-- player-card -->
```

| GitHub label  | In the game   |
| ------------- | ------------- |
| `idea`        | New idea      |
| `considering` | Considering   |
| `planned`     | Planned       |
| `building`    | Building      |
| `released`    | Ready to play |

**What's new** lists up to five released, closed cards ordered by GitHub's closure time. Closure time is a convenient sorting hint. Closing a ticket or merging code alone never marks it released. A player in an old tab may need to save and reopen to try a change. Never force a reload.

**Trust decision.** The owner and trusted maintainers are responsible for the text and status. While the label remains, edits become visible on the next fresh read without reapproval. An outside issue author could edit their own issue later, so the model limits cards to issues opened by the repository owner. Create a separate owner-authored issue when curating an outside suggestion. Revisit this if the group of maintainers grows.

## Reading public issues

The [board model](../tests/feedback/board.ts) makes a single [list issues request](https://docs.github.com/en/rest/issues/issues#list-repository-issues) when needed. No sign-in, club code, token, Vercel request or background polling.

```text
GET https://api.github.com/repos/theseventhwave/mycraft/issues?state=all&labels=player-visible&per_page=100&sort=updated&direction=desc

share one in-flight read between Ideas and What's new
cache a valid list with no eligible rows as an empty board, including lists of only PRs or outside authors
ignore pull requests, other authors and issues missing the exact label
require exactly one known status and one well-formed card block
keep only title, summary and status for display
show text literally, never render HTML or Markdown
```

**What reaches the browser.** GitHub returns full public issue objects, including author information and body text. The model discards everything except the card fields after sorting. Never fetch comments, display the raw issue as a fallback, follow returned links or log the response. The private inbox is a separate repository. Client filtering is only for presentation.

- Bound the small club board to the 100 most recently updated matching entries. If GitHub [reports more](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api), show “Showing recent ideas.” Remove the label from older cards to keep the list manageable.
- [GitHub's anonymous limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) is 60 requests per hour per public IP. Devices on the same Wi-Fi share it. Reuse only the filtered result in memory for ten minutes per browser tab. Two continuously used tabs would normally need about 12 successful reads per hour combined. Reloading clears the cache.
- A label edit, removal or rename takes effect on the next fresh read, subject to GitHub caching. Previously public copies cannot be recalled. After cache expiry, a failed read shows **Ideas are unavailable right now**. An empty successful list clears old cards. Invalid responses never replace the menu or prompt a reload.
- Give requests an eight-second timeout. Wait at least one minute before allowing another read after failure. Respect a longer rate-limit reset or retry interval. Retry only on a later visit. A board failure never blocks sending.

## Sending privately

Use an empty private repository with Issues enabled and access limited to the reviewing adult. Keep all code in MyCraft. Use one [Vercel Node function](https://vercel.com/docs/functions/runtimes/node-js) under a separate [project root](https://vercel.com/docs/monorepos). No new database or individual accounts.

- Keep the shared code in memory for the tab. Save unsent text in [per-tab session storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage) so a reload keeps it. A browser may restore tabs. Say “Use Discard before sharing this device.” Clear the form and stored revision on Discard or confirmed success. If storage fails, keep text in memory and explain the limit. Other apps on the same origin may access browser storage. A generated nickname or avatar, if added later, stays local.
- Send once over HTTPS to the fixed production endpoint. Use no cookies, redirects, referrer or URL parameters. Allow POST and Content-Type on OPTIONS. For `https://theseventhwave.github.io`, return that exact Access-Control-Allow-Origin on preflight, success and error responses with `Vary: Origin` and `Cache-Control: no-store`. Other Pages projects can share this origin. Check the code on the server. It can be passed along and establishes no individual identity.
- Require JSON. Bound the stream to 4,096 bytes before parsing. Only accept code, category (idea, bug or change), description (1–400 characters) and, for bugs only, expected behaviour (1–200). Reject blank text, unexpected keys and control characters except line feeds. No profiles, worlds, screenshots or device identifiers. Never log credentials, request bodies or provider error text.
- Give only the production function an expiring fine-grained token for the inbox with [Metadata read](https://docs.github.com/en/rest/repos/repos#get-a-repository) and [Issues write](https://docs.github.com/en/rest/issues/issues#create-an-issue). It can read and edit private issues. Keep the inbox private throughout its lifetime. Stop writes before changing visibility. Check notification email copies, deletion and retention before use.

```text
on Send:
    freeze this draft revision, disable Send and save a possibly sent flag before dispatch
    make one request with a 16-second deadline
    check the club code, rate limit and fields
    GET the configured repository without sending the child's text
    match repository ID, owner ID, full name, private visibility, Issues enabled and repository not archived
    POST one issue with a category-only title and indented literal text
    accept only a 201 receipt with a positive integer issue number
    clear only the acknowledged draft revision and re-enable Send
```

Allow three seconds to read the incoming body and five seconds per GitHub call. Both GitHub calls use the fixed API host with [redirects disabled before sending](https://developer.mozilla.org/en-US/docs/Web/API/Response/redirected). Keep the draft on every failure. Do not retry automatically.

| Outcome                                                                                            | Message                                                            |
| -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------ |
| Wrong code or invalid input                                                                        | Explain what to check.                                             |
| Metadata failure or definite refusal, including an ordinary 403                                    | “Your message wasn't sent. Please try again later.”                |
| 429 or 403 with zero remaining requests or an explicit retry interval                              | “Please wait a little before trying again.”                        |
| Lost write receipt, network failure during a write, ambiguous server failure or incomplete success | “We couldn't tell if it arrived. Sending again might make a copy.” |

Restore a possibly sent draft with a duplicate warning and an explicit Send again option. Never restore a busy state. Clear the flag on a definite refusal unless an earlier attempt is still uncertain. Treat an unreadable browser reply as uncertain. Repeated taps while sending are ignored. A late success cannot erase a newer draft. An adult can combine duplicates after a manual retry.

## Operations and checks still needed

- Start with a proposed [Vercel firewall rule](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) of ten POST attempts per IP per minute, excluding OPTIONS. Review [Hobby usage](https://vercel.com/docs/plans/hobby) on the existing account before inviting friends. Ten kids sending five messages daily for 30 days would mean 1,500 POSTs plus preflights and retries. Each successful submission makes two GitHub calls.
- Use [production-only secrets](https://vercel.com/docs/environment-variables/sensitive-environment-variables) and [protect non-production URLs](https://vercel.com/docs/deployment-protection). Rotate by [redeploying](https://vercel.com/docs/environment-variables) with new secrets, testing the old and new codes and revoking replaced tokens. For shutdown, block submissions, revoke compromised credentials and disable the endpoint. Existing game saves and public board reads continue.
- With dummy data, verify permissions, actual rate limits, email copies, deletion, signed-out privacy, refusal of redirects, and CORS. Check desktop and physical iPad behaviour with weak connectivity, shared Wi-Fi, storage denied and concurrent game saves. Verify label edits and withdrawal against real public cards before inviting kids.

## Verification

Run `node --test tests/feedback.test.ts` on Node 24. The [tests](../tests/feedback.test.ts) use synthetic transports and cover all five findings in the [third review](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7675242446). Live setup and device testing remain separate.
