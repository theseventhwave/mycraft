# Ideas & Feedback · Reviewed design for [#19](https://github.com/theseventhwave/mycraft/issues/19)

**Use two GitHub issue lists.** A child can send a message to the private inbox through Vercel. An adult writes a separate, public summary in MyCraft. The game reads those summaries straight from GitHub when a player opens the board.

This incorporates the [third design review](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7675242446) and the [implementation review](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7675563055). The owner curates the board and marks releases manually. There is no board deployment, approval action, state branch or generated board file. The [manual game release](../.github/workflows/pages.yml) passes only the public submission URL to the game build.

```text
Share feedback  →  Vercel checks the submission  →  Private inbox issue
                                                         ↓
                                             Adult writes a fresh summary
                                                         ↓
Ideas and What's new  ←  Signed-out public read  ←  MyCraft issue
```

## What the kids see

Enter the club code before opening the published game. The [entry screen](../src/club.ts) checks access before loading the game and any seed link. From Home or Pause, open **Ideas & Feedback**. Play and saving continue independently of both services once inside.

The server accepts a join request with a code or a remembered pass. It returns a shared pass derived from the code with HMAC-SHA256 and an independent server key. This step never calls GitHub and works when submissions are disabled. Each page load checks the pass with Vercel. If the check fails, the menu stays locked. An already loaded game, including a cached history entry, can keep running. Every send checks the pass again.

Remember access in local storage for this browser profile, separate from drafts and world data. Anyone with this profile can play and send. With blocked storage, joining lasts for this page. Other sites on the same Pages origin can read browser storage. Treat the pass as a shared credential. The code and pass stay out of URLs, logs, saves and public builds. This deters casual visitors. The game files on Pages and public issues remain accessible.

When another tab joins, a waiting entry screen checks the new pass with the server. An open game uses the current pass on the next explicit **Send**. It never restarts or resends automatically. A successful pass check leaves storage alone. If another tab saved a different pass during code entry, check the stored pass with the server. Only after a definite rejection, check the candidate again before replacing the unchanged rejected pass. Temporary errors leave storage alone.

If sending fails because the code changed, try Send again if another tab has already renewed access. Otherwise, save the world and reload **the same tab** to enter the new code. Closing the tab can lose the draft. If draft storage failed, copy the message first. The server distinguishes an intentional pause from a temporary outage on Send. When submissions are paused, the board and draft editor explain the pause. Players can still read or discard a draft and reload the same tab when sending resumes.

| Step     | Player experience                                                                                                                           |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| Choose   | **I have an idea**, **Something is broken** or **Something could be better**.                                                               |
| Describe | For a bug, answer “What happened?” and “What did you expect?” Show a character counter.                                                     |
| Check    | “An adult will read this. Leave out your name, school and contact details.” Show the draft, **Send** and **Discard**.                       |
| Confirm  | After a private issue is created, show **Sent for review**. “Thanks! An adult will read your message. Some ideas may show up on the board.” |
| Browse   | For example, **Blue flowers · Planned** with “Grow blue flowers in your garden.” No links to GitHub, profiles or discussion.                |

Use the existing [menu handling](../src/main.ts). Keep the world paused. Support touch, mouse, trackpad and keyboard. Leave room for the iPad keyboard. Typing P, E or numbers must work in forms. Use Tab to focus the card list or message preview and Page Down to scroll. Escape returns one screen. A late reply must never dismiss a save conflict, recapture the pointer or switch worlds.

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

**What's new** opens by default and lists up to five released, closed cards ordered by GitHub's closure time. **Ideas** shows new ideas, suggestions under consideration, planned features and work in progress. Released cards never appear in Ideas. Closure time is a convenient sorting hint. Closing a ticket or merging code alone never marks it released. A player in an old tab may need to save and reopen to try a change. Never force a reload.

**Trust decision.** The owner and trusted maintainers are responsible for the text and status. While the label remains, edits become visible on the next fresh read without reapproval. An outside issue author could edit their own issue later, so the game limits cards to issues opened by the repository owner. Create a separate owner-authored issue when curating an outside suggestion. Revisit this if the group of maintainers grows.

## Reading public issues

The [board reader](../src/feedback/board.ts) makes a single [list issues request](https://docs.github.com/en/rest/issues/issues#list-repository-issues) when needed. No sign-in, club code, token, Vercel request or background polling.

```text
GET https://api.github.com/repos/theseventhwave/mycraft/issues?state=all&labels=player-visible&per_page=100&sort=updated&direction=desc

share one in-flight read between Ideas and What's new
cache a valid list with no eligible rows as an empty board, including lists of only PRs or outside authors
ignore pull requests, other authors and issues missing the exact label
require exactly one known status and one well-formed card block
keep only title, summary and status for display
show text literally, never render HTML or Markdown
```

**What reaches the browser.** GitHub returns full public issue objects, including author information and body text. The reader discards everything except the card fields after sorting. Never fetch comments, display the raw issue as a fallback, follow returned links or log the response. The private inbox is a separate repository. Client filtering is only for presentation.

- Bound the small club board to the 100 most recently updated matching entries. If GitHub [reports more](https://docs.github.com/en/rest/using-the-rest-api/using-pagination-in-the-rest-api), show “Showing recent ideas.” Remove the label from older cards to keep the list manageable.
- [GitHub's anonymous limit](https://docs.github.com/en/rest/using-the-rest-api/rate-limits-for-the-rest-api) is 60 requests per hour per public IP. Devices on the same Wi-Fi share it. Reuse only the filtered result in memory for ten minutes per browser tab. Two continuously used tabs would normally need about 12 successful reads per hour combined. Reloading clears the cache.
- A label edit, removal or rename takes effect on the next fresh read, subject to GitHub caching. Previously public copies cannot be recalled. After cache expiry, a failed read shows **The board is unavailable right now**. An empty successful list clears old cards. Invalid responses never replace the menu or prompt a reload.
- Give requests an eight-second timeout. Wait at least one minute before allowing another read after failure. Respect a longer rate-limit reset or retry interval. Retry only on a later visit. A board failure never blocks sending.

## Sending privately

Use an empty private repository with Issues enabled and access limited to the reviewing adult. Keep all code in MyCraft. Use one [Vercel Node function](https://vercel.com/docs/functions/runtimes/node-js) under a separate [project root](https://vercel.com/docs/monorepos). No new database or individual accounts.

- Use the pass from the entry screen on each submission. The game never stores the code with the draft. Save unsent text in [per-tab session storage](https://developer.mozilla.org/en-US/docs/Web/API/Window/sessionStorage) so a reload keeps it. A browser may restore tabs. Say “Use Discard before sharing this device.” Clear the form and stored revision on Discard or confirmed success. If storage fails, keep text in memory and explain the limit. Other apps on the same origin may access browser storage. A generated nickname or avatar, if added later, stays local.
- On page hide, clear the club code and feedback screen, and detach pending replies from the draft. Returning via Back or Forward rebuilds an open feedback screen at the board, reading the current tab draft again. The game world stays loaded. Each stored change gets a fresh revision, even if the text matches an older draft. Check that the saved copy is still current before replacing or removing it.
- Send once over HTTPS to the fixed production endpoint. Use no cookies, redirects, referrer or URL parameters. Allow POST and Content-Type on OPTIONS. For `https://theseventhwave.github.io`, return that exact Access-Control-Allow-Origin on preflight, success and error responses with `Vary: Origin` and `Cache-Control: no-store`. Other Pages projects can share this origin. Check the code on the server. It can be passed along and establishes no individual identity.
- Require JSON. Bound the stream to 4,096 bytes before parsing. Only accept the pass or club code, category (idea, bug or change), description (1–400 characters) and, for bugs only, expected behaviour (1–200). Reject blank text, unexpected keys and control characters except line feeds. No profiles, worlds, screenshots or device identifiers. Never log credentials, request bodies or provider error text.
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

Restore a possibly sent draft with a duplicate warning and an explicit Send again option. Never restore a busy state. Clear the flag on a definite refusal unless an earlier attempt is still uncertain. Keep an earlier warning through edits, undo and reload until Discard or confirmed delivery. After a failed retry, both the board and check screen explain that this try failed and an earlier message may still have arrived. Treat an unreadable browser reply as uncertain. Repeated taps while sending are ignored. A late success cannot erase a newer draft. An adult can combine duplicates after a manual retry.

## Setting up the inbox

The published game requires the configured endpoint. Local development on loopback with no endpoint skips the gate and leaves sending off. The [game menu](../src/feedback/menu.ts) and [composer](../src/feedback/composer.ts) have no GitHub credentials. The [endpoint](../feedback/api/feedback.ts) refuses submissions outside production. Use this setup for a new installation.

1. Create a private repository under `theseventhwave` with Issues enabled. Verify access and notification settings. Record its name and numeric ID from `gh api repos/theseventhwave/REPO --jq '{id, full_name, private, has_issues}'`, replacing `REPO` with the inbox name. Keep it private permanently.
2. Create a fine-grained token for that repository only, with Issues read/write and Metadata read. Choose a unique club code of at most 128 characters. Use a short phrase with no leading or trailing spaces. Keep both values out of GitHub comments, local game settings and build logs.
3. Create a separate Vercel project from MyCraft, root directory `feedback`, framework **Other**, Node 24 and production branch `master`. The [Node function](https://vercel.com/docs/functions/runtimes/node-js) uses Web Request and Response and no external dependencies. Enable Vercel system environment variables so the function can check `VERCEL_ENV`. Protect previews and old deployment URLs.
4. Configure the firewall limit below before enabling the function. Set these variables in **Production only** and deploy. First test with dummy data.

| Vercel environment variable | Value                                                                           |
| --------------------------- | ------------------------------------------------------------------------------- |
| `FEEDBACK_REPO`             | Private repository name without owner                                           |
| `FEEDBACK_REPO_ID`          | Numeric repository ID                                                           |
| `FEEDBACK_TOKEN`            | Sensitive, expiring token restricted to the inbox                               |
| `FEEDBACK_CLUB_CODE`        | Sensitive, shared club code                                                     |
| `CLUB_SIGNING_KEY`          | Sensitive, random 32-byte secret encoded as hex, separate from the GitHub token |
| `FEEDBACK_ENABLED`          | Set to `true` only when ready                                                   |

5. Set the public GitHub Actions **variable** `MYCRAFT_FEEDBACK_URL` in MyCraft to the stable HTTPS production URL ending in `/api/feedback`. No trailing slash, redirects, query parameters or secrets. Run the approved manual Pages release. The build exposes this URL as `VITE_FEEDBACK_URL`. Removing the URL would prevent the published game from opening. Disable feedback independently with the server flag.
6. Create the labels above in the public repository. Test an adult-authored card and a dummy private submission. Check the receipt, inbox visibility and absence of the original text from the board. Delete test data and verify that removing the label withdraws the card on the next fresh read.

## Operating checks

- Each page load and submission counts toward the same limit on shared Wi-Fi. Set a [Vercel firewall rule](https://vercel.com/docs/vercel-firewall/vercel-waf/rate-limiting) for the project that denies excess traffic above ten POST attempts per IP per minute, excluding OPTIONS. The firewall enforces this across instances. A firewall response without CORS headers looks like a lost receipt to the browser. Review [Hobby usage](https://vercel.com/docs/plans/hobby) on the existing account before inviting friends. Ten kids sending five messages daily for 30 days would mean 1,500 POSTs plus preflights and retries. Each successful submission makes two GitHub calls.
- Use [production-only secrets](https://vercel.com/docs/environment-variables/sensitive-environment-variables) and [protect non-production URLs](https://vercel.com/docs/deployment-protection). Rotate by [redeploying](https://vercel.com/docs/environment-variables) with new secrets, testing the old and new codes and revoking replaced tokens. To pause feedback, redeploy with `FEEDBACK_ENABLED=false`. Blocking all POSTs also stops new players from joining. To invalidate remembered passes, change the club code to a fresh value and redeploy the endpoint. Rotate the signing key too if reverting to a previously used code. No Pages release is needed for rotation.
- With dummy data, verify permissions, actual rate limits, email copies, deletion, signed-out privacy, refusal of redirects, and CORS. Check desktop and physical iPad behaviour with weak connectivity, shared Wi-Fi, storage denied and concurrent game saves. Verify label edits and withdrawal against real public cards before inviting kids.

## Verification

Run `node --test tests/feedback.test.ts` on Node 24. The [tests](../tests/feedback.test.ts) use synthetic transports and cover all five findings in the [third review](https://github.com/theseventhwave/mycraft/issues/19#issuecomment-7675242446). Run `CHROME_CHANNEL=chrome npm run test:feedback` with installed Chrome or `npm run test:feedback` with Playwright Chromium. For keyboard and retry checks in Playwright WebKit, run `npm run test:feedback -- --webkit`. Chrome also checks a real back/forward cache restoration after another page discarded the draft and created a new one. Access checks cover wrong codes, seed links, fresh profiles, second tabs, forged passes, code changes and preserved worlds. The [browser checks](../tests/feedback-browser.mjs) run the real menu and handler on two loopback origins, with both GitHub transports simulated. They exercise actual CORS responses, reload during a send, Discard, a late receipt during play, storage denial and an unavailable board. They never use a live inbox or request pointer capture. Live setup and physical iPad testing remain separate.
