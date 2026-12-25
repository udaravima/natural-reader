# Natural Reader sustainability options

The project already has an MIT license, self-hosting documentation, a contribution guide and a sample story. Keep the core easy to run for free. Start with one small experiment and measure the time it takes.

| Option | First experiment | Decision point |
|---|---|---|
| Voluntary contributions | Choose a payout account you control and confirm that you can receive funds. Add only a verified public sponsor URL to the repository. | Compare net contributions to actual hosting and testing costs over three months. |
| [Installation help](INSTALLATION_PILOT.md) | Offer one scheduled session on a system the customer controls. Cover installation, local speech, model sizing and a backup check. The customer enters credentials and retains access. | Track preparation, session and follow-up hours. Continue only if the fee covers all three. |
| Hosted pilot | Start with synthetic files on one isolated deployment. Measure idle RAM, storage growth, queue wait times, model usage, backup recovery time and support load. | Before accepting private documents, establish per-user metering, deletion, incident response and backup restoration. |

## Estimate operating costs

For a one-hour setup call with 30 minutes of prep and 15 minutes of follow-up, budget 1.75 hours plus any direct expenses. Set the rate yourself. Make ongoing support a separate agreement.

For hosting, divide monthly fixed costs by paying users, then add the measured per-user costs of storage, speech, inference, payment processing and support time. Repeat for low and high usage. A 128,000-token model sharing a context configuration may still queue concurrent requests. Benchmark simultaneous users before promising response times.

### Estimating chat and media costs

Track input and output tokens, speech time, approved render attempts and database growth separately. Slow web lookups can add a model step. Each approved media retry uses a request, and cancellation may leave the upstream renderer running. Estimate backup retention with the [media storage query](MAINTENANCE.md#monitoring-media-jobs). Measure peak memory and queue time with the intended model before raising concurrency.

## Public launch checklist

- Link the two-project demo and the tested release. Keep the homelab address and login private.
- Publish a sponsorship link only after verifying the recipient and payment setup.
- Keep the contribution guide open to documentation, translations, accessibility feedback and test reports.
- State the scope of any paid help, support hours and exclusions before taking bookings.
