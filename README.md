# Quits

Photograph the bill. The split comes up.

![A question, a split by dish, an expense by hand and the line, with invented people](docs/phone.png)

- **Snap it.** Claude reads every line of the bill. Quits checks that the lines and the tax come to the total, and works out who pays what.
- **It asks when it isn't sure.** "4 thalis, 5 of you. Who didn't have one?" Tap a face. After the same answer twice it stops asking.
- **Change anything with a tap.** Tap a dish, tap who had it. Or say it: "The gobi was only for me and Asha."
- **Everything works by hand too.** How much, what for, save. Type what somebody pays and the others share the rest. A switch in Settings turns Claude off altogether.
- **It knows who usually comes along.** In a group of twenty it starts with the few who were out together, going by the last expenses.
- **Settle up** with the fewest payments there can be. Then you're quits.
- **Pay by UPI.** Everybody has one profile with their UPI ID, in all their groups. The one who is owed shows a code with the amount in it, or the other copies the ID.
- **Friends join with one tap.** They open the group's link and tap their name. No store, no email, no password.
- **No ads,** no premium, no categories to pick.

## Run it

```
docker run -d --name quits -p 8000:8000 -v quits:/data \
  -e QUITS_SECRET_KEY="$(openssl rand -hex 32)" \
  -e QUITS_ORIGIN=http://localhost:8000 \
  -e ANTHROPIC_API_KEY=... \
  ghcr.io/rithviknishad/quits
docker exec quits python manage.py create_owner me --name "Your name"
```

Open the link it prints. It works once.

| Setting | |
|---|---|
| `QUITS_ORIGIN` | Where people open it. **Passkeys belong to this address for good.** Outside `localhost` it must be https |
| `QUITS_SECRET_KEY` | Required. Signs the sessions |
| `ANTHROPIC_API_KEY` | Without it everything works, but you type the expenses |
| `QUITS_MONTHLY_LIMIT_USD`, `QUITS_TOTAL_LIMIT_USD` | What reading may cost per person, and for everybody together, each month. 2 and 10 by default |
| `QUITS_FIRST_MODEL`, `QUITS_SECOND_MODEL` | `claude-haiku-5-5` reads. `claude-opus-5-6` looks again when the sum fails |
| `QUITS_EXTRA_HOSTS` | Other host names to answer to, separated by commas |

Everything is in `/data`: one SQLite file and the photos. Run **one** copy: SQLite has one writer. To back up, use `sqlite3 quits.db ".backup copy.db"` rather than copying the live file, plus the `photos` folder.

Does it read well? `docker exec -i quits python manage.py try_reading < bill.jpg` prints what the model sees and saves nothing.

## Who can see what

- **The link is the key to a group.** Whoever has it can join and see the group's expenses. Anybody in the group can replace it.
- **A name belongs to the first phone that taps it.** Another phone has to be let in, from the first one or by somebody in the group. Somebody else can only let it into that one group.
- **One person is one profile,** also in groups they haven't joined. Joining one group never opens another: somebody in the other one has to say yes.
- **A UPI ID is changed only by whoever it belongs to,** and all their groups see that it changed. An admin can note one for somebody who hasn't joined yet.
- **Admins** rename and delete the group, replace its link, choose admins, merge two names, and take people out. Whoever starts a group is one. Everybody else can do everything with money, and leave when they are quits.
- **Deleting** always asks, and says what isn't settled. For 30 days an admin can bring the group back, then it's gone with its photos.
- **To Anthropic** go the photos, without location or other metadata, the names in the group and the sentences people type. Balances and other expenses never do.

## From Settle Up

`manage.py import_settleup --owner me < dump.json` brings groups over with their whole history, and can run again while friends still use the old app. A group is kept only if every balance comes out as Settle Up shows it, within a rupee of rounding. The format is described in `backend/quits/settleup.py`.

## Work on it

`nix develop path:./nix`, or have uv, Node 24 and just. Then `just setup`, `just api`, `just app` and `just owner`. `just check` and `just e2e` are what CI runs.

| | |
|---|---|
| `backend/quits/decide.py` | Is it certain who pays what, or what is the one question? No database, no AI |
| `backend/quits/money.py` | Splitting, and the fewest payments. Pure functions |
| `backend/quits/readers/` | The only place that names an AI vendor |
| `backend/quits/scans.py` | From a photo or a sentence to a saved expense |
| `backend/quits/ledger.py` | Everything that changes money, and the history |
| `backend/quits/people.py` | Profiles, roles, merging, deleting: who may do what |
| `frontend/src/stage/` | The table: one set of faces that moves between the line, the bill and the plate |
| `frontend/src/screens/group.tsx` | The table's views: the line, questions about a photo, settling up |
| `frontend/src/screens/by-hand.tsx`, `expense.tsx` | Adding by hand, and changing every part of an expense |
| `frontend/src/lib/dishes.ts` | What happens to the total when a dish is changed. Pure functions |

MIT. The interface uses [CARE UI](https://github.com/ohcnetwork/careui)'s components and tokens (MIT), copied into `frontend/src/components/ui` and `frontend/src/index.css`.
