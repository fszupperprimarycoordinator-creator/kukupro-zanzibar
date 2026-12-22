# Offline use and sync

**Offline, everything except signing in works.** The first visit must be online so the app can be stored. Saving writes to the phone first and never waits for the network.

## On reconnect
1. Each action was queued with its own ID, in the same transaction as the record.
2. The queue is sent in order. The server applies each action completely or not at all.
3. The server remembers IDs. If a reply is lost and the phone resends, the server answers "already done". Nothing is counted twice.
4. The phone downloads changes made by others.

Sync runs on opening the app, on reconnecting, on returning to it, after each save and every minute while open. **It does not run while the app is closed.** The top of every screen shows the state: `Synced`, `2 to send`, `Offline`, `Not synced`, or `1 need you`.

Photos and PDFs are sent **after** all records, so a large photo never delays a death or a sale. Other phones receive the name and date only, and download the file when someone opens it.

## When two phones change things
| Case | Result |
|---|---|
| Both record deaths, sales or feed | Both are kept |
| Both edit the same record (e.g. a house) | The second phone sees both versions and chooses *mine* or *theirs*. Nothing is overwritten silently. |
| Both sell the last birds offline | The first to reach the server wins. The second is refused with the reason and can be undone. |
| One phone records a medicine while another, offline, sells from that flock | Both are kept, and the sale is shown as urgent: *sold during a withdrawal period* |
| Both finish the same task | Both are kept; the task is done |
| A photo is removed | The file is deleted from the server, and from each phone at its next sync |
| Something depends on a refused record | It waits until that is settled; unrelated work continues |
| A person is removed from the team | The farm is cleared from their phone at the next sync |

## Limits
- **The withdrawal block only knows what has reached the phone.** Sync before selling, especially when someone else treats the birds.
- Unsent records exist only on that phone. If it is lost first, they are lost. Settings > Backup saves a file.
- The browser may delete stored data when the phone is very full. Installing the app lowers this risk.
- Two phones that both log the same round for the same flock create two logs, and deaths are added. Agree who records each house.
