(function (root) {
  'use strict';

  var AID_DIRECTORY = {
    DE: [
      {
        name: 'Tafel Deutschland (Emergency Food Banks)',
        category: 'Food',
        contact: 'https://www.tafel.de/ueber-uns/tafel-suche',
        note: 'Find local food distribution centers by postal code across Germany.'
      },
      {
        name: 'Jobcenter / Sozialamt Soforthilfe (Vorschuss)',
        category: 'Financial / Emergency',
        contact: '§ 42 SGB I / § 24 SGB II — Local Jobcenter or Sozialamt',
        note: 'Emergency cash advance for immediate food and essential living needs.'
      },
      {
        name: 'Ärztlicher Bereitschaftsdienst & Kinder-Notdienst',
        category: 'Pediatric Medical',
        contact: 'Tel: 116 117 (24/7) | Emergency: 112',
        note: '24/7 medical on-call service; prescribed children medicines are covered by GKV.'
      },
      {
        name: 'TelefonSeelsorge / Caritas Familienhilfe',
        category: 'Family Support',
        contact: 'Tel: 0800 111 0 111 | https://www.caritas.de',
        note: 'Free, confidential 24/7 family & social crisis counseling.'
      }
    ],
    US: [
      {
        name: 'Feeding America Food Bank Locator',
        category: 'Food',
        contact: 'https://www.feedingamerica.org/find-your-local-foodbank',
        note: 'Locate local food pantries and meal programs by ZIP code.'
      },
      {
        name: '211 Essential Community Services',
        category: 'Financial / Medical / Food',
        contact: 'Dial 211 | https://www.211.org',
        note: '24/7 free referral to food, utility, and emergency prescription assistance.'
      }
    ],
    EU: [
      {
        name: 'European Emergency Number & Cross-Border Aid',
        category: 'Emergency',
        contact: 'Tel: 112 | https://ec.europa.eu',
        note: 'EU-wide emergency medical, fire, and rescue dispatch.'
      }
    ]
  };

  function redactPII(text) {
    if (typeof text !== 'string') return '';
    return text
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[REDACTED_EMAIL]')
      .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, '[REDACTED_IBAN]')
      .replace(/(?:\+?\d[\d\s\-()]{6,}\d)/g, '[REDACTED_PHONE]');
  }

  function filterSlyData(slyData, policy) {
    var result = { forwarded: {}, blockedKeys: [] };
    if (!slyData || typeof slyData !== 'object') return result;

    var allowed = (policy && Array.isArray(policy.allowed_downstream)) ? policy.allowed_downstream : [];
    var keys = Object.keys(slyData);
    for (var i = 0; i < keys.length; i++) {
      var k = keys[i];
      if (allowed.indexOf(k) !== -1) {
        result.forwarded[k] = typeof slyData[k] === 'string' ? redactPII(slyData[k]) : slyData[k];
      } else {
        result.blockedKeys.push(k);
      }
    }
    return result;
  }

  function validateNetworkSpec(manifest, network) {
    var checks = [];
    checks.push({
      id: 'manifest_schema',
      ok: Boolean(manifest && manifest.schema_version && Array.isArray(manifest.networks) && manifest.networks.length > 0),
      label: 'Manifest declares schema_version and networks'
    });
    checks.push({
      id: 'front_agent_exists',
      ok: Boolean(
        manifest &&
        manifest.networks &&
        manifest.networks[0] &&
        network &&
        Array.isArray(network.tools) &&
        network.tools.some(function (t) { return t.name === manifest.networks[0].front_agent; })
      ),
      label: 'Front agent exists in network tools'
    });
    checks.push({
      id: 'sly_data_deny_default',
      ok: Boolean(network && network.sly_data_policy && network.sly_data_policy.default === 'deny'),
      label: 'sly_data policy is deny-by-default'
    });
    checks.push({
      id: 'consent_required',
      ok: Boolean(manifest && manifest.peer_policy && manifest.peer_policy.require_user_consent === true),
      label: 'Peer policy requires explicit user consent'
    });
    return {
      valid: checks.every(function (c) { return c.ok; }),
      checks: checks
    };
  }

  function getAidResources(regionCode) {
    var code = String(regionCode || 'DE').trim().toUpperCase();
    return {
      region: code,
      resources: AID_DIRECTORY[code] || AID_DIRECTORY.EU
    };
  }

  async function lookupDrugSafety(drugName, fetchImpl) {
    var fetcher = fetchImpl || (typeof fetch !== 'undefined' ? fetch : null);
    var cleanName = redactPII(String(drugName || '').trim());
    if (!cleanName) {
      return { ok: false, error: 'Medication name is required' };
    }
    if (!fetcher) {
      return { ok: false, error: 'Fetch API unavailable' };
    }

    var encoded = encodeURIComponent('openfda.brand_name:"' + cleanName + '" openfda.generic_name:"' + cleanName + '"');
    var labelUrl = 'https://api.fda.gov/drug/label.json?search=' + encoded + '&limit=1';
    var recallUrl = 'https://api.fda.gov/drug/enforcement.json?search=' + encodeURIComponent('product_description:"' + cleanName + '"') + '&limit=3';

    var warnings = [];
    var recalls = [];

    try {
      var labelRes = await fetcher(labelUrl);
      if (labelRes.ok) {
        var labelData = await labelRes.json();
        var item = labelData.results && labelData.results[0];
        if (item) {
          if (item.boxed_warning && item.boxed_warning[0]) warnings.push('Boxed Warning: ' + item.boxed_warning[0].slice(0, 320));
          else if (item.warnings && item.warnings[0]) warnings.push('Warning: ' + item.warnings[0].slice(0, 320));
        }
      }
    } catch (_e) {
      // Non-fatal: continue to enforcement lookup
    }

    try {
      var recallRes = await fetcher(recallUrl);
      if (recallRes.ok) {
        var recallData = await recallRes.json();
        var rList = recallData.results || [];
        for (var i = 0; i < rList.length; i++) {
          recalls.push({
            recall_number: rList[i].recall_number,
            classification: rList[i].classification,
            status: rList[i].status,
            reason: (rList[i].reason_for_recall || '').slice(0, 220),
            date: rList[i].report_date
          });
        }
      }
    } catch (_e2) {
      // Non-fatal
    }

    return {
      ok: true,
      drug: cleanName,
      warnings: warnings,
      recalls: recalls,
      source: 'U.S. FDA openFDA (api.fda.gov)'
    };
  }

  async function sha256Hex(input) {
    var str = typeof input === 'string' ? input : JSON.stringify(input);
    if (typeof crypto !== 'undefined' && crypto.subtle && typeof TextEncoder !== 'undefined') {
      var buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
      return Array.from(new Uint8Array(buf)).map(function (b) {
        return b.toString(16).padStart(2, '0');
      }).join('');
    }
    var nodeCrypto = typeof require !== 'undefined' ? require('crypto') : null;
    if (nodeCrypto) {
      return nodeCrypto.createHash('sha256').update(str).digest('hex');
    }
    return 'unavailable';
  }

  async function runAgentNetwork(options) {
    var query = redactPII(String((options && options.query) || '').trim());
    var regionCode = (options && options.regionCode) || 'DE';
    var slyData = (options && options.slyData) || {};
    var network = (options && options.network) || {};
    var byok = options && options.byok;
    var fetchImpl = options && options.fetchImpl;

    var slyFilter = filterSlyData(slyData, network.sly_data_policy);
    var lower = query.toLowerCase();
    var isMedQuery = /\b(ibuprofen|paracetamol|acetaminophen|amoxicillin|aspirin|tylenol|advil|drug|medicine|medication|recall|dose)\b/i.test(lower);

    var toolOutputs = {};
    if (isMedQuery) {
      var tokens = query.replace(/[^a-zA-Z0-9\s-]/g, ' ').trim().split(/\s+/);
      var candidateDrug = tokens.find(function (t) {
        return /^(ibuprofen|paracetamol|acetaminophen|amoxicillin|aspirin|tylenol|advil)$/i.test(t);
      }) || tokens[tokens.length - 1];
      toolOutputs.med_safety_checker = await lookupDrugSafety(candidateDrug, fetchImpl);
    } else {
      toolOutputs.aid_navigator = getAidResources(regionCode);
    }

    var summary = '';
    var mode = 'zero-key-deterministic';

    if (byok && byok.apiKey && byok.endpoint && (fetchImpl || typeof fetch !== 'undefined')) {
      var fetcher = fetchImpl || fetch;
      try {
        var llmRes = await fetcher(byok.endpoint, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + byok.apiKey
          },
          body: JSON.stringify({
            model: byok.model || 'gpt-4o-mini',
            messages: [
              {
                role: 'system',
                content: 'You are CareAid Desk triage_coordinator. Summarize only the grounded tool output below clearly and concisely. Never invent medical advice.'
              },
              {
                role: 'user',
                content: 'Query: ' + query + '\nSanitized context: ' + JSON.stringify(slyFilter.forwarded) + '\nTool output: ' + JSON.stringify(toolOutputs)
              }
            ]
          })
        });
        if (llmRes.ok) {
          var llmJson = await llmRes.json();
          var text = llmJson && llmJson.choices && llmJson.choices[0] && llmJson.choices[0].message && llmJson.choices[0].message.content;
          if (text) {
            summary = text;
            mode = 'byok-llm';
          }
        }
      } catch (_err) {
        // Fall back to deterministic summary
      }
    }

    if (!summary) {
      if (toolOutputs.med_safety_checker) {
        var m = toolOutputs.med_safety_checker;
        summary = 'Medication check for "' + m.drug + '" (' + m.source + '): ' +
          m.warnings.length + ' label warning(s), ' + m.recalls.length + ' recent enforcement recall(s) found.';
      } else {
        var a = toolOutputs.aid_navigator;
        summary = 'Verified emergency aid resources for region ' + a.region + ': ' +
          a.resources.map(function (r) { return r.name + ' (' + r.contact + ')'; }).join(' | ');
      }
    }

    var receiptPayload = {
      timestamp: new Date().toISOString(),
      mode: mode,
      sanitized_query: query,
      forwarded_sly_keys: Object.keys(slyFilter.forwarded),
      blocked_sly_keys: slyFilter.blockedKeys,
      summary: summary
    };
    var digest = await sha256Hex(receiptPayload);

    return {
      mode: mode,
      summary: summary,
      toolOutputs: toolOutputs,
      slyFilter: slyFilter,
      receipt: {
        sha256: digest,
        payload: receiptPayload
      }
    };
  }

  var api = {
    AID_DIRECTORY: AID_DIRECTORY,
    redactPII: redactPII,
    filterSlyData: filterSlyData,
    validateNetworkSpec: validateNetworkSpec,
    getAidResources: getAidResources,
    lookupDrugSafety: lookupDrugSafety,
    sha256Hex: sha256Hex,
    runAgentNetwork: runAgentNetwork
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.CareAidRuntime = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
