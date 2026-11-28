# Yam 0.2.7: the stop keys after Yam takes over a running broker (N10)

Status: **specified 2026-11-27, before the code.** The owner, on finding 1 of the 0.2.6 guest run
(`~/setup-logs/guest-rebuild/uat-026/REPORT.md`): "Fix it first". It is N10 of the 0.2.3 run, seen again.

## What the person saw

After any open of Yam that takes over a broker that was already running, Access → You said Stop every agent works
"with Stop every agent at the top of Access, or Stop on the chip while an agent works; this window has no key for it".
Before the open it said "with Control-Option-Shift-Escape, from anywhere". Two opens do this:
- macOS's Quit & Reopen, after the Screen Recording grant;
- a plain quit and open: the broker outlives the app, so the next open finds it running.

## What it did, measured on 0.2.6 (aa85b53b) before any change

On a fresh clone of `yam-m27-base`, with the rig's agent connected (`~/setup-logs/guest-rebuild/uat-027/REPORT.md`,
frames `mac/m-02`…`m-11`):
- Before any reopen: You said "from anywhere". With Finder in front, Control-Option-Shift-Escape stopped every agent.
  The audit has `access.stopped` "by The stop keys (Control-Option-Shift-Escape)", and the agent's `access_status` said
  `stopped: true`.
- After a plain quit and open: the app took the broker over (`broker.adopted`, and a new broker process), and the agent
  reconnected by itself. You said "this window has no key for it". The keys still stopped every agent: the same audit
  entry, `stopped: true`, and the agent's next call was refused with `ACCESS_STOPPED`, "Agents were stopped by a
  person. Nothing was done."
- After macOS's Quit & Reopen: see the report.

So the emergency stop worked; Access said it did not. A person who believes the screen has no key to stop an agent.

## Why

- The app registers the chord, then reports it once, as it opens: `tellChord` → `POST /access/chord`, through the
  service (`startAccess` in `apps/desktop/src/main/index.ts`).
- The service, started by that open, then takes the broker over for the app (`adoptAsTheApp`, `POST
  /access/broker/adopt` with `startup: true`). The broker that held the report exits, and a new one starts under the
  app.
- A broker keeps the report in memory only (`chord` in `packages/surface-control/src/server.ts`). The new one has none,
  so its status has no `chord`, and Access says the window has no key.
- The stop itself does not use the report: the chord's handler reaches the service's stop route, which writes the stop
  for every broker and tells the one running. That is why the keys still worked.

## 0.2.7: the service tells a new broker the app's last report

Two places could carry the report across a broker change:
- (a) The app tells it again after the takeover. But the takeover is the service's, and nothing tells the app when the
  broker under the service changes: the app would have to guess when to tell it again.
- (b) The service keeps the app's last report and tells it to any broker it reaches that has not heard it.

**Chosen: (b).** The service finds the broker for every call it relays (`start()` in `accessRoutes`), so it is the one
place that sees each change. The report is the app's fact about its own keys, and it outlives any one broker.

- `accessRoutes` keeps the last `chord` body the person's app sent and the broker that accepted it (its URL and token).
- On every later call it relays, once it has found the broker: if that broker is not the one that accepted the report,
  the service sends the report to it first, as the app (`POST /access/chord`). When that is accepted, the service
  remembers this broker. When it fails, the call goes on as before, and the next call tries again.
- Access reads its status every 15 s and on events, through the same routes. So within one read of the takeover, the
  new broker has the report and You says "with Control-Option-Shift-Escape, from anywhere".
- A report from a caller that is not the person's app is not kept: only the app has keys.
- When the app quits, its service goes with it, and so does the kept report. The next open reports again.
- On Linux the report also carries GNOME's shortcuts on the keys (W5-1061). It is kept and re-told whole.

**Test:** `packages/cli/test/service-chord-retold.test.ts`. Brokers are stand-ins that keep what they were told:
- the app's report reaches broker A;
- the next relayed call, finding broker B, tells B the same report before the call itself;
- a further call to B tells nothing again;
- a report B refuses is told again on the next call;
- a report from the service's own caller (not the person) is not kept.

## Proof in guests (`~/setup-logs/guest-rebuild/uat-027/REPORT.md`)

- Mac, a fresh clone of `yam-m27-base` with 0.2.7, the rig's agent connected:
  - before any reopen, after macOS's Quit & Reopen, and after a plain quit and open: You says "with
    Control-Option-Shift-Escape, from anywhere";
  - each time, the keys pressed with another app in front stop every agent: the audit's `access.stopped`, the agent's
    `stopped: true`, and its next call refused.
- Ubuntu, a clone of `yam-w5l-ready` with the 0.2.7 `.deb`: after a quit and open, the keys still stop the agent, and
  You says what holds the keys.

## Version

0.2.7, lockstep PATCH (memory `yam-minor-version-per-delivered-build`), on `claude/yam-025-41c741` at aa85b53b (0.2.6).
