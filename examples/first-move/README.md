# First Move

Lane 3 · Apache-2.0 · [LICENSE](LICENSE)

Three tables seat four people each. Each has one empty seat. Three late guests want to sit together. Who can move first?

## Try it offline

Open [first-move.html](first-move.html). Click **Next** or select a case. Each case shows its rule, search query and receipt ID from the same evidence build. The four Markdown cards are in [cards/](cards/).

Groups stay together and may move once. Check that the whole party fits at the destination before anyone stands up. Nobody waits in the aisle.

- **Chain** — Q agrees to move alone from B to C. Both members of P move from A to B. The late guests take A.
- **Unknown** — Ask only Q. Skip questions whenever existing consent allows a plan.
- **Locked** — Q declines. With Q staying at B, no table can seat all three newcomers.
- **Standstill** — A has one fixed guest and P (2). B has R (3). C has one fixed guest and S (2). Everyone agrees. On paper, R fits at C, P and S fit at B, and the newcomers fit at A. Yet each table has only one vacancy. Nobody can start.

## Planner

[plan.mjs](plan.mjs) exports `plan(job)`. It minimizes seated guests moved, then groups moved, then breaks ties alphabetically.

Inputs use three tables of up to 12 seats each, up to six existing groups, anonymous IDs of 1–4 uppercase letters and at most one unknown permission.

```sh
node --input-type=module -e "import {plan} from './plan.mjs'; import jobs from './examples.json' with {type:'json'}; console.log(plan(jobs.chain))"
```

## Reproduce on Node 24

Only installation needs network access.

```sh
npm ci --ignore-scripts --no-audit --no-fund
npm test
npm run check
npm run replay
```

The suite has 11 tests. Check validates [files.v5](proof/files.v5), [pin.json](proof/pin.json) and four bundled receipts.

Replay packs only the four cards with `@knolo/box` 0.1.2, mounts them through `@knolo/mcp` 0.2.4 and runs `knolo_search`. It uses `@knolo/cli` 6.2.11 for `receipt export --redact`, `verify` and `cite`. A separate temporary directory preserves the originals. Rebuild timestamps may change IDs. Redaction retains query text. Use only the four public queries.

[Raw results](proof/results.jsonl) contain four matching verify/cite pairs. Receipts establish retrieval integrity only. They cannot establish seating conditions, consent or planner correctness.

```text
sha256 0a9f94049addf2ffd5eaa97b1191af25479237bef4da241a2cb40131886cd740
stateRoot sha256-9ae53e69d6dfb599c3914e0449a720d2f3833d59ff269ce414d9353cbb41a57b
```

Repository guides · [Pack, share and mount](../../docs/guides/pack-share-mount.md) · [Receipt bundles](../../docs/guides/receipt-bundle.md)

AI-generated, entirely fictional, with no client material. Before real use, check the venue and obtain actual consent.
