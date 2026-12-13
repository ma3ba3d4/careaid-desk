const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const fs = require('node:fs');
const path = require('node:path');

const {
  redactPII,
  filterSlyData,
  validateNetworkSpec,
  getAidResources,
  lookupDrugSafety,
  runAgentNetwork
} = require('../runtime.js');

const root = path.join(__dirname, '..');
const manifest = JSON.parse(fs.readFileSync(path.join(root, 'agent-manifest.json'), 'utf8'));
const network = JSON.parse(fs.readFileSync(path.join(root, 'careaid_desk.network.json'), 'utf8'));

describe('Open Agentic Web MVP 0.3 conformance', () => {
  it('validates agent-manifest.json and careaid_desk.network.json', () => {
    const res = validateNetworkSpec(manifest, network);
    assert.equal(res.valid, true);
    assert.equal(res.checks.every((c) => c.ok), true);
  });

  it('enforces deny-by-default sly_data filtering and PII redaction', () => {
    const filtered = filterSlyData(
      {
        region_code: 'DE',
        patient_name: 'Private Name',
        notes: 'Call +49 170 1234567',
        email: 'user@example.com'
      },
      network.sly_data_policy
    );
    assert.deepEqual(filtered.forwarded, { region_code: 'DE' });
    assert.deepEqual(filtered.blockedKeys.sort(), ['email', 'notes', 'patient_name']);
    assert.equal(redactPII('Contact user@example.com or +49 170 1234567'), 'Contact [REDACTED_EMAIL] or [REDACTED_PHONE]');
  });

  it('returns verified regional aid resources in zero-key mode with SHA-256 receipt', async () => {
    const out = await runAgentNetwork({
      query: 'Need emergency food and pediatric aid',
      regionCode: 'DE',
      slyData: { region_code: 'DE', patient_name: 'Secret' },
      network
    });
    assert.equal(out.mode, 'zero-key-deterministic');
    assert.ok(out.toolOutputs.aid_navigator.resources.length >= 3);
    assert.deepEqual(out.slyFilter.blockedKeys, ['patient_name']);
    assert.match(out.receipt.sha256, /^[a-f0-9]{64}$/);
  });

  it('queries openFDA safely via mocked fetch without leaking sly_data', async () => {
    const mockFetch = async (url) => {
      if (url.includes('label.json')) {
        return {
          ok: true,
          json: async () => ({ results: [{ warnings: ['Do not exceed daily dose.'] }] })
        };
      }
      return {
        ok: true,
        json: async () => ({ results: [{ recall_number: 'D-001', classification: 'Class II', status: 'Ongoing', reason_for_recall: 'Mislabeling', report_date: '20260101' }] })
      };
    };

    const res = await lookupDrugSafety('Ibuprofen', mockFetch);
    assert.equal(res.ok, true);
    assert.equal(res.warnings.length, 1);
    assert.equal(res.recalls.length, 1);

    const run = await runAgentNetwork({
      query: 'Check Ibuprofen recall',
      regionCode: 'DE',
      slyData: { patient_name: 'Private Child' },
      network,
      fetchImpl: mockFetch
    });
    assert.equal(run.mode, 'zero-key-deterministic');
    assert.ok(run.summary.includes('Ibuprofen'));
    assert.deepEqual(run.slyFilter.blockedKeys, ['patient_name']);
  });
});
