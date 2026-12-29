# Working on Quits

Read `README.md` first. Rules that aren't obvious from the code:

- **The model reads, the code counts.** A model never adds, splits or touches a balance. It returns what is printed; `decide.py` finds the doubts and `money.py` does every sum.
- **Never save a doubtful value.** A change to `decide.py` needs a test for the case it opens and the case it closes. When in doubt, ask the person one question that can be answered with a tap.
- **Nothing needs the AI.** Whatever Claude can do has a way by hand that is as short: the same faces, the same tap. A new AI feature comes with it, and every question can be skipped.
- **Whatever changes can be undone,** with one message at a time: `offer()` in `lib/undo.ts`.
- **Money is whole paise in integers.** No floats, no stored balances. Shares and payments always add up to the amount.
- **Everything that changes money goes through `ledger.py`,** which also writes the history.
- **A profile says who somebody is, `Member.user` says what they may see.** Never give access because of a profile, or a name.
- **Whoever can change a UPI ID can redirect money.** Only the person themselves, and it shows in the history of all their groups.
- **Less than a rupee is quits** (`money.owed`), everywhere somebody sees a balance. The books keep the paise.
- **Access goes through `Group.objects.of(user)`,** which leaves deleted groups out. A new endpoint needs a line in `test_a_stranger_sees_nothing`. Not visible means 404, not 403.
- **Never hold a transaction open while a model reads.** SQLite has one writer.
- **Only people have colour.** Everything else in the interface is ink. The table (`src/stage`) is one object that outlives the views, so faces move and are never redrawn.
- **`lib/share.ts` mirrors `money.split`.** Change both, with both tests.
- **No real bills, names, groups or amounts in the repo.** It is public. Tests make their own.
- After changing the API: `just types`. After changing a model: `makemigrations`.
- Text is for somebody at a restaurant counter: short, plain, no jargon, and it says what to do next.
- `just check` and `just e2e` must pass. The iphone project is Safari's engine; don't skip it.
