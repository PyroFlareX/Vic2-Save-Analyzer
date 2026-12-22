(function (global) {
  'use strict';

  var MONTHS = [
    'January', 'February', 'March', 'April', 'May', 'June',
    'July', 'August', 'September', 'October', 'November', 'December'
  ];

  var wasm = null;
  var initPromise = null;
  var textEncoder = typeof TextEncoder !== 'undefined' ? new TextEncoder() : null;
  var textDecoder = new TextDecoder('utf-8');

  function attach(instance) {
    var ex = instance && instance.exports;
    if (!ex || !ex.memory || typeof ex.vic2_parse !== 'function' || typeof ex.vic2_result_len !== 'function') {
      throw new Error('Invalid parser.wasm');
    }
    wasm = ex;
  }

  function init(url) {
    if (wasm) return Promise.resolve();
    if (initPromise) return initPromise;
    var base = (global.document && global.document.baseURI) || (global.location && global.location.href) || '';
    var target = url || new URL('./parser.wasm', base).href;
    initPromise = fetch(target)
      .then(function (resp) {
        if (!resp.ok) throw new Error('Could not load parser.wasm (HTTP ' + resp.status + ')');
        return resp.arrayBuffer();
      })
      .then(function (buf) { return WebAssembly.instantiate(buf, {}); })
      .then(function (result) { attach(result.instance); })
      .catch(function (err) { initPromise = null; throw err; });
    return initPromise;
  }

  function initWithBytes(bytes) {
    return WebAssembly.instantiate(bytes, {}).then(function (result) {
      attach(result.instance);
    });
  }

  function parseSaveBytes(bytes) {
    if (!wasm) throw new Error('Vic2Parser.init() must finish before parsing');
    var input = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    var len = input.length;
    var ptr = wasm.vic2_alloc(len);
    if (len > 0 && !ptr) throw new Error('WASM allocation failed');
    new Uint8Array(wasm.memory.buffer, ptr, len).set(input);

    var outPtr = wasm.vic2_parse(ptr, len);
    var outLen = wasm.vic2_result_len();
    var json = textDecoder.decode(new Uint8Array(wasm.memory.buffer, outPtr, outLen));

    wasm.vic2_dealloc(ptr, len);
    return JSON.parse(json);
  }

  function parseSave(text) {
    if (!textEncoder) throw new Error('TextEncoder is not available');
    return parseSaveBytes(textEncoder.encode(String(text)));
  }

  function formatDate(raw) {
    var s = (raw || '').trim();
    var m = /^(\d+)\.(\d+)\.(\d+)$/.exec(s);
    if (!m) return s;
    var year = Number(m[1]);
    var month = Number(m[2]);
    var day = Number(m[3]);
    if (month < 1 || month > 12) return s;
    return MONTHS[month - 1] + ' ' + day + ', ' + year;
  }

  function isReady() {
    return !!wasm;
  }

  global.Vic2Parser = {
    init: init,
    initWithBytes: initWithBytes,
    parseSave: parseSave,
    parseSaveBytes: parseSaveBytes,
    formatDate: formatDate,
    isReady: isReady
  };
})(typeof window !== 'undefined' ? window : globalThis);
