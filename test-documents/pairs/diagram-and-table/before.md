# Request flow

The client sends each request through the gateway before it reaches a
service.

```mermaid
flowchart LR
  client[Web client] --> gateway[API gateway]
  gateway --> service[Review service]
  service --> db[(Database)]
```

The gateway checks the token on every request and rejects an expired one.

| Component | Owner | Language |
| --- | --- | --- |
| Web client | Frontend team | TypeScript |
| API gateway | Platform team | Go |
| Review service | Review team | TypeScript |

Each component ships on its own schedule:

- The web client ships every week.
- The gateway ships when the platform team needs a change.
- The review service ships after each milestone.
