# CareAid Desk — Open Agentic Web (MVP Profile 0.3)

Privacy-first family medication safety & emergency aid navigator built for the **Open Agentic Web Challenge**.

- **Live Site:** https://ma3ba3d4.github.io/careaid-desk/
- **Demo Video:** https://youtu.be/mVky_O06rsw

## Architecture & Conformance
- **`agent-manifest.json`**: Declares the `careaid_desk` network, `triage_coordinator` front agent, and `peer_policy` (`require_user_consent: true`, `allow_sly_data_egress: false`).
- **`careaid_desk.network.json`**: Portable 3-agent Neuro SAN-compatible network (`triage_coordinator`, `med_safety_checker`, `aid_navigator`) with deny-by-default `sly_data_policy`.
- **`runtime.js`**: Browser-native runtime supporting zero-key deterministic execution, optional BYOK OpenAI-compatible routing, live `api.fda.gov` medication label/recall lookups, PII redaction, and Web Crypto SHA-256 privacy receipts.
- **Peer Action Bridge**: Listens on `window.postMessage` for `careaid:action` (`get_aid_resources`, `lookup_drug_safety`).

## Local Verification
```bash
node --test test/runtime.test.js
```
