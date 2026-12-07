# Return Lift

Operate a coupled pair of freight cabins. A goes down when B goes up, and a station brake holds both cabins at the marked platforms. A stroke uses energy or returns it to a six-unit store according to the cargo in both cabins. Each adopted delivery keeps its original cargo handoff and stroke record.

Run `python3 -m http.server 8000` from this folder and open `http://localhost:8000/`. Everything runs locally in the browser. Use `node --test` to run the model checks. No package installation is needed.

## Tickets

- **Lower the stone** (`down`) — the original work ticket: stone crate hung in cabin A at A6, cabin B empty at B0, store 4. Release the brake and use the original `↓ A down` control for real one-floor strokes.
- **Raise the glass** (`up`) — the original counterweight ticket.
- **Lower the stone · 热闸下放 Hot-brake gate** (`hotdown`) — the new stage built from the identical original Lower-the-stone opening, with the hot brake rules below. Open it from the ticket selector or the **进入「热闸下放」关** button. The ordinary tickets, shaft, stone crate, main store, Save/Reopen, exports, and Receiving desk are all preserved.

## 热闸下放 Hot-brake gate rules

- Brake heat starts at `0` for the stage. Every stroke adds the energy it **really generated** to the heat in full — the spilled part counts too — while the six-unit store settles with the original energy math.
  - A6→A5 with the stone (A load 5, B load 0): work −4, generated 4; store 4→6 (kept 2, spill 2); heat **4**.
  - A5→A4: generated 4 again; the store is full so kept 0 and spill 4; store stays **6**, cumulative spill **6**, heat **8**.
- The ordinary **Latch brake / 驻闸** control locks only while heat is `≤ 4`. At A4 after one ventilation wait heat is 6, so an ordinary latch is refused and the board is unchanged.
- **A4 is the ventilation position**: the **Wait one beat / 等一拍通风** control removes 2 heat per beat (minimum 0). A wait only cools — it never latches the brake or unloads cargo.
- At A4 the single unique **spare brake plate** may be sacrificed with **Sacrifice the spare plate & lock / 牺牲唯一备用闸片立即锁闸** to lock immediately at any heat; the heat is kept truthfully (e.g. 8) and the plate count is really consumed (`1 → 0`).
- While the brake is not latched, the original cargo transfer still refuses to unload the stone crate. Delivery still ends with the original **Unload A** cargo button and **Adopt delivery** key.

## Auto-dock 自动停靠

The **Auto-dock** button makes the system itself decide and execute one real plan from the current A4 point:

- The quote panel shows both real plans — cooling (two waits + ordinary latch = 5 counted beats at the canonical A4 state, heat ends 4, plate kept) and plate sacrifice (one lock beat = 3 counted beats, heat stays 8, plate consumed). The two manual **Choose plan** buttons run a chosen quote directly; they do not replace the system decision.
- Beat count from shift start: descent strokes, waits, and the docking lock each cost one beat; the initial brake release and the post-lock unloading cost none. The default hard deadline is **5 beats**; the policy box lets you set another hard deadline and/or make keeping the spare plate a hard condition.
- The default system policy preserves the unique spare plate first, so at the canonical A4 point it runs the cooling route in 5 beats and explicitly reports that the 3-beat wish was sacrificed. A hard deadline of 3 forces the plate route (3 beats, plate consumed) and reports that the plate-keeping wish was sacrificed.
- If the hard constraints conflict (e.g. deadline 3 plus keep-plate hard), Auto-dock stops at A4: no lock, no unload, no plate consumption, and the conflict is explained.
- Save/Reopen stores the action log. On reopen the gate heat and consumed plates are reconciled against the real drive/wait/lock records, and play continues from the same state (a mid-cooling state after one wait is supported).

## Receiving desk independent plate read

The original intake still checks cargo IDs, A/B floors, stored energy, and cumulative spill against the adopted ticket's real evidence. The desk additionally makes its own site read of **actually used spare plates (0 or 1)** in the `plates` field:

- A ticket that really consumed a plate (`platesUsed = 1`) is **refused** on read `0` and accepted on read `1`.
- A cooling-wait ticket (`platesUsed = 0`) is accepted on read `0` (and refused on read `1`).
- A blank/unreadable read returns **waiting** for the supplement. A refused check never changes the real unloading or the real plate consumption.

## Checks

- `node --test --test-reporter=tap` runs the original 30 model/receipt/session checks plus `test/hotbrake.test.mjs` covering the gate numbers, refusals, both docking routes, hard conflicts, save/reopen reconciliation, and the receipt plate cross-read.
