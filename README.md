# Nocturne Observatory

[Observing ledger](https://xiaoyu7799.github.io/nocturne-observatory/) · [Studionet contract](https://explorer-studio.genlayer.com/address/0xBe65D9376e27F3fBf07709d9a20c158985fd1795)

Nocturne helps telescope cooperatives schedule one exclusive reservation per observing hour. The scheduler and applicants share one reference site, UTC clock, elevation floor and ephemeris source. Each applicant nominates a distinct target. GenLayer validators independently check its five-point trajectory and the official solar-presence markers before accepting the application. The scheduler allocates the hour using that finalized evidence and a deterministic policy. Only the selected wallet can confirm. Visitors can inspect every accepted trajectory and export a confirmed observing window as an iCalendar event.

## Allocation policy

1. Open one hourly window per scheduler wallet and UTC start time. The elevation floor is 10–60 degrees.
2. Nominate one of the Moon, Mars, Jupiter or Saturn. A window holds up to two applications, each with a distinct target and applicant. The scheduler cannot apply to their own window. The application stores five independently verified elevation samples in centidegrees and their solar-presence markers.
3. The scheduler allocates. Every checkpoint in the hour, sampled at 15-minute intervals including both endpoints, must carry the Horizons night marker in every application. Eligible targets meet the declared elevation floor at all five points. The target with the highest minimum elevation wins, with exact ties resolved by application order.
4. The selected applicant confirms the exclusive offer. An ineligible window closes without an offer. Accepted trajectories, decisions and confirmed reservations remain in the ledger.

The contract uses strict equivalence for each NASA JPL Horizons observer table. URL parameters fix the site, target, sample interval and UTC range. Validators independently fetch the same official service. The parser matches the target ID and each timestamp and validates the documented solar-presence field and normalizes the angles using conservative flooring. A missing or malformed response cannot install an application or its evidence. Finality, execution result, consensus result and finalized storage are checked independently.

[Horizons API](https://ssd-api.jpl.nasa.gov/doc/horizons.html) · [Observer table manual](https://ssd.jpl.nasa.gov/horizons/manual.html)

## Use the ledger

- [Confirmed observing window](https://xiaoyu7799.github.io/nocturne-observatory/?window=1#ledger)
- [Daylight exclusion](https://xiaoyu7799.github.io/nocturne-observatory/?window=2#ledger)

Connect MetaMask or OKX Wallet for Stable Studionet 61999. Demo wallets are generated and signed in browser memory. Use the Stable Studionet faucet to fund test wallets. Reloading discards demo keys. The signed action preview shows the account, network and operation. After submission, the transaction link remains available through finality and read-back. A successful execution with a failed read-back offers a read retry.

The reference point is near the Maunakea summit at longitude −155.4681°, latitude 19.825°, elevation 4.205 km. Nocturne is an independent scheduling application. Its records create reservations within a scheduler's program. They do not grant access to the Gemini telescope or any third-party facility. Ephemerides establish geometry at the sampled times. Clouds, terrain, equipment, actual site rules and between-sample changes are outside the decision. Reservations can be inspected after their scheduled dates. This version has no cancellation or offer-expiry mechanism.

## Build and verify

```sh
npm ci
npm run dev
npm run build
python -m unittest discover -s tests
node scripts/verify-deployment.mjs /tmp/nocturne-deployed.py
python -m pip install genvm-linter==0.11.0
genvm-lint check /tmp/nocturne-deployed.py
```

- [Active contract and deployment hash](public/deployment.json)
- [Stable Studionet receipts and read-backs](evidence/studionet.json)
- [Official GenVM lint](evidence/genvm-lint.txt)
- [Exact deployed-source match](evidence/source-match.json)
- [Browser Demo wallet signatures and calendar export](evidence/browser-signing.json)
- [Desktop and narrow-screen checks and EIP-1193 routing](evidence/browser-checks.json)

The acceptance script deploys a fresh instance with test GEN and independent ephemeral wallets. It refuses to overwrite an existing receipt journal. The first deployment verified a batch of three trajectories. The second verified each applicant separately and requested a separate Sun trajectory during allocation. In both deployments, the allocation leader completed execution, the majority disagreed, and the finalized window stayed open. The active contract reads the solar-presence marker from the same observer response as the target evidence. [First deployment](evidence/deployment-v1.json) · [Second deployment](evidence/deployment-v2.json) · [First disagreement receipt](evidence/first-allocation-consensus.json) · [Second acceptance journal](evidence/studionet-v2.json)

## Photography

“Gemini North at night,” International Gemini Observatory/NOIRLab/NSF/AURA, [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The hero renders a cropped and color-graded view. [Original image](https://commons.wikimedia.org/wiki/File:Gemini_North_at_night_(noao-02833).jpg)
