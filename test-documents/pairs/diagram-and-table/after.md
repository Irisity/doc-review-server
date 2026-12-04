# Request flow

The client sends each request through the gateway before it reaches a
service.

```mermaid
flowchart LR
  client[Web client] --> gateway[API gateway]
  gateway --> auth[Token check]
  auth --> service[Review service]
  service --> db[(Database)]
```

The gateway checks the token on every request and rejects an expired one
with status 401.

| Component | Owner | Language |
| --- | --- | --- |
| Web client | Frontend team | TypeScript |
| API gateway | Platform team | Rust |
| Review service | Review team | TypeScript |

Each component ships on its own schedule:

- The review service ships after each milestone.
- The web client ships every week.
- The gateway ships when the platform team needs a change.
