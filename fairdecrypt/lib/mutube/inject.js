(function () {
if (document.mutube) return;
document.mutube = true;

var originalIsTypeSupported = window.MediaSource.isTypeSupported.bind(window.MediaSource);
var vp9Hw = false;
try {
  vp9Hw = !!originalIsTypeSupported('video/webm; codecs="vp09.00.41.08"');
} catch (e) {}

var BLOCK_4K_HDR = false;
var ua = navigator.userAgent || '';
var fastBox = /AppleTV(11|14|18)[-,]1/.test(ua);
var hdBox = /AppleTV5[-,]3/.test(ua);
var capOn = !fastBox && !vp9Hw;
var SHOW_BANNER = !/AppleTV(5[-,]3|6[-,]2|11[-,]1|14[-,]1|18[-,]1)/.test(ua);

var dclFired = false;
document.addEventListener('DOMContentLoaded', function () { dclFired = true; });
window.addEventListener('load', function () {
  if (!dclFired) {
    document.dispatchEvent(new Event('DOMContentLoaded'));
    window.dispatchEvent(new Event('DOMContentLoaded'));
  }
  if (SHOW_BANNER && document.body) {
    var d = document.createElement('div');
    d.style.cssText = 'position:fixed;left:40px;bottom:40px;right:40px;z-index:2147483647;background:#000;color:#fff;font:26px monospace;padding:14px;word-break:break-all;opacity:0.9';
    d.textContent = 'MuTube: ' + (hdBox ? 'CAP ON (Apple TV HD rules)' : (capOn ? 'CAP ON (4K60 blocked)' : 'CAP OFF')) + ' | VP9 ' + (vp9Hw ? 'HW' : 'SW') + ' | ' + ua;
    document.body.appendChild(d);
    setTimeout(function () { if (d.parentNode) d.parentNode.removeChild(d); }, 15000);
  }
});

var script = document.createElement('script');
script.src = "https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js?v=" + Date.now();
script.async = true;
document.head.appendChild(script);

var dimOverlayTimer = setInterval(function () {
  var container = document.getElementById('container');
  if (!container || !document.documentElement) return;

  var overlay = document.createElement('div');
  overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:#000;opacity:0;pointer-events:none;z-index:2147483646;';
  document.documentElement.appendChild(overlay);

  var style = container.style;
  var stylePrototype = Object.getPrototypeOf(style);
  var originalSetProperty = stylePrototype.setProperty;
  stylePrototype.setProperty = function (name, value, priority) {
    if (this === style && name === 'opacity') {
      var containerOpacity = parseFloat(value);
      if (isFinite(containerOpacity)) {
        overlay.style.opacity = String(Math.max(0, Math.min(1, 1 - containerOpacity)));
        return originalSetProperty.call(this, name, '1', priority);
      }
    }
    return originalSetProperty.apply(this, arguments);
  };

  var initialOpacity = parseFloat(window.getComputedStyle(container).opacity);
  if (isFinite(initialOpacity) && initialOpacity < 1) {
    overlay.style.opacity = String(1 - initialOpacity);
    originalSetProperty.call(style, 'opacity', '1', 'important');
  }

  clearInterval(dimOverlayTimer);
}, 250);

window.MediaSource.isTypeSupported = function (mimeType) {
  var parts = mimeType
    .split(';')
    .map(function (p) { return p.trim(); })
    .filter(function (p) { return p; });

  if (capOn) {
    var w = 0, h = 0, fps = 0;
    parts.forEach(function (p) {
      var kv = p.split('=');
      if (kv.length === 2) {
        var v = parseFloat(kv[1].replace(/"/g, ''));
        if (kv[0] === 'width') w = v;
        else if (kv[0] === 'height') h = v;
        else if (kv[0] === 'framerate') fps = v;
      }
    });
    if ((w > 2560 || h > 1440) && (!fps || fps > 30)) return false;
    if (hdBox && (mimeType.indexOf('vp09') !== -1 || mimeType.indexOf('vp9') !== -1)) {
      var ok720 = w <= 1280 && h <= 720;
      var ok1080 = w <= 1920 && h <= 1080 && fps > 0 && fps <= 30;
      if (!(ok720 || ok1080)) return false;
    }
    if (mimeType.indexOf('vp09.02') !== -1) {
      if ((w > 1920 || h > 1080) && (!fps || fps > 30)) return false;
      if (BLOCK_4K_HDR && (w > 2560 || h > 1440)) return false;
    }
  }

  var cleaned = parts
    .filter(function (p) { return !(p.indexOf('width=') === 0 || p.indexOf('height=') === 0); })
    .join('; ');
  return originalIsTypeSupported(cleaned);
};
})();
