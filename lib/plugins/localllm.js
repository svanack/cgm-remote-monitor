'use strict';

var times = require('../times');

var DEFAULT_URL = 'http://localhost:11434';
var DEFAULT_MODEL = 'llama3';
var CACHE_TTL = times.mins(5).msecs;

function init() {

  var localllm = {
    name: 'localllm'
  , label: 'Local LLM'
  , pluginType: 'pill-minor'
  };

  var serverCache = { result: null, fetchedAt: 0, fetching: false };

  localllm.setProperties = function setProperties(sbx) {
    sbx.offerProperty('localllm', function setLLM() {
      if (serverCache.result && Date.now() - serverCache.fetchedAt < CACHE_TTL) {
        return serverCache.result;
      }
      return null;
    });
  };

  localllm.checkNotifications = function checkNotifications(sbx) {
    var now = Date.now();

    if (serverCache.result && now - serverCache.fetchedAt < CACHE_TTL) { return; }
    if (serverCache.fetching) { return; }
    if (now - sbx.lastSGVMills() > times.mins(10).msecs) { return; }

    var bgMgdl = sbx.lastSGVMgdl();
    if (!bgMgdl) { return; }

    var url = (sbx.extendedSettings && sbx.extendedSettings.url) || DEFAULT_URL;
    var model = (sbx.extendedSettings && sbx.extendedSettings.model) || DEFAULT_MODEL;
    var prompt = buildPrompt(sbx, bgMgdl);

    serverCache.fetching = true;
    queryLLM(url, model, prompt, function onResult(err, text) {
      serverCache.fetching = false;
      if (!err && text) {
        serverCache.result = {
          insight: text
        , shortInsight: text.length > 40 ? text.substring(0, 37) + '...' : text
        , displayLine: 'LLM: ' + text
        };
        serverCache.fetchedAt = Date.now();
        console.info('[localllm] insight cached:', serverCache.result.shortInsight);
      }
    });
  };

  localllm.updateVisualisation = function updateVisualisation(sbx) {
    var prop = sbx.properties.localllm;
    sbx.pluginBase.updatePillText(localllm, {
      label: 'AI'
    , value: prop ? prop.shortInsight : '?'
    , hide: !prop
    });
  };

  // Exposed for testing
  localllm.buildPrompt = buildPrompt;
  localllm.queryLLM = queryLLM;

  function buildPrompt(sbx, bgMgdl) {
    var bg = sbx.scaleMgdl(bgMgdl);
    var units = sbx.unitsLabel;
    var iob = sbx.properties.iob;
    var cob = sbx.properties.cob;
    var direction = sbx.properties.direction;
    var ar2 = sbx.properties.ar2;
    var thresholds = sbx.settings.thresholds;

    var lines = [
      'You are a concise diabetes care assistant. Analyze this data and respond in 15 words or less.'
    , ''
    , 'Current BG: ' + bg + ' ' + units
    ];

    if (direction && direction.label) {
      lines.push('Trend: ' + direction.label);
    }
    if (iob && iob.display) {
      lines.push('IOB: ' + iob.display + 'U');
    }
    if (cob && cob.cob != null) {
      lines.push('COB: ' + cob.cob + 'g');
    }
    if (ar2 && ar2.displayLine) {
      lines.push(ar2.displayLine);
    }

    lines.push('Target range: ' + sbx.scaleMgdl(thresholds.bgTargetBottom) + '-' + sbx.scaleMgdl(thresholds.bgTargetTop) + ' ' + units);
    lines.push('');
    lines.push('Brief status:');

    return lines.join('\n');
  }

  function queryLLM(baseUrl, model, prompt, callback) {
    var request = require('request');
    var normalizedUrl = baseUrl.replace(/\/+$/, '');
    var isOpenAI = /\/v1$/.test(normalizedUrl);

    var endpoint, body;
    if (isOpenAI) {
      endpoint = normalizedUrl + '/chat/completions';
      body = {
        model: model
      , messages: [{ role: 'user', content: prompt }]
      , max_tokens: 60
      , temperature: 0.3
      , stream: false
      };
    } else {
      endpoint = normalizedUrl + '/api/generate';
      body = {
        model: model
      , prompt: prompt
      , stream: false
      , options: { num_predict: 60, temperature: 0.3 }
      };
    }

    request({
      url: endpoint
    , method: 'POST'
    , json: body
    , timeout: 30000
    }, function(err, resp, resBody) {
      if (err) {
        console.warn('[localllm] Request error:', err.message);
        return callback(err);
      }

      var text;
      try {
        if (isOpenAI) {
          text = resBody.choices[0].message.content.trim();
        } else {
          text = (resBody.response || '').trim();
        }
      } catch (e) {
        console.warn('[localllm] Parse error:', e.message);
        return callback(e);
      }

      if (!text) { return callback(new Error('Empty LLM response')); }
      callback(null, text);
    });
  }

  return localllm;
}

module.exports = init;
