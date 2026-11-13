/**
 * srcdoc of a live JS card: SDK bootstrap (window.adash) in <head>, then the
 * agent's html (or a default full-size <div id="app">), then the agent's js as
 * <script type="module">. The bootstrap is plain ES2017 text that runs inside
 * the sandboxed iframe (opaque origin); it talks to the board only through
 * parent.postMessage and only listens to messages whose source is the parent.
 */
import { SDK_TIMEOUT_MS } from '../../../../shared/types';

/**
 * Deepest nesting a window.adash argument may have. postMessage can serialize far
 * deeper values than the receiving page can read back (Chrome drops a ~2000-level
 * object as a 'messageerror', so the call would just time out); the card rejects
 * such calls at once instead. Measured: 1500 levels arrive, 2000 do not.
 */
export const SDK_MAX_DEPTH = 1000;
import type { CardSelf, Theme } from './protocol';

/** Card tokens (mirror of the light/dark values in styles.css), always injected. */
const TOKENS_CSS = `:root{color-scheme:light;--fg:#1d1d1f;--fg-2:rgba(60,60,67,.76);--fg-3:rgba(60,60,67,.5);--fill:rgba(120,120,128,.12);--fill-2:rgba(120,120,128,.2);--sep:rgba(60,60,67,.16);--accent:#0066d6;--pos:#1a7f37;--neg:#c7252a;--warn:#a35200;--font:-apple-system,BlinkMacSystemFont,system-ui,"Segoe UI",Inter,Roboto,"Helvetica Neue",sans-serif;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace}
:root[data-theme="dark"]{color-scheme:dark;--fg:rgba(245,245,247,.92);--fg-2:rgba(235,235,245,.78);--fg-3:rgba(235,235,245,.46);--fill:rgba(118,118,128,.22);--fill-2:rgba(118,118,128,.32);--sep:rgba(84,84,88,.55);--accent:#80beff;--pos:#4cd47a;--neg:#ff9a92;--warn:#ffb340}`;

/** Element defaults, only for fragments (a full document styles itself). */
const BASE_CSS = `html,body{margin:0;height:100%;background:transparent;color:var(--fg);font:14px/1.4 var(--font);font-variant-numeric:tabular-nums}
body{box-sizing:border-box;overflow:auto}
#app{box-sizing:border-box;width:100%;height:100%;padding:2px 16px 16px}
button{font:inherit;color:var(--accent);background:var(--fill);border:0;border-radius:8px;padding:4px 10px;cursor:pointer}
button:hover{background:var(--fill-2)}
input,select,textarea{font:inherit;color:inherit;background:var(--fill);border:1px solid var(--sep);border-radius:8px;padding:4px 8px}
a{color:var(--accent)}`;

const RUNTIME = `(function(){"use strict";
var INIT=__INIT__,OFFSET=__OFFSET__,TAG="__adash",P=window.parent,TIMEOUT=INIT.timeoutMs,MAXDEPTH=INIT.maxDepth;
var seq=0,pending=new Map(),handlers={change:[],resize:[],theme:[]},me=Object.assign({},INIT.self),inEcho=false;
var slice=Array.prototype.slice,root=document.documentElement;
function post(m){m[TAG]=1;P.postMessage(m,"*");}
function setTheme(t){root.setAttribute("data-theme",t);root.style.colorScheme=t;}
setTheme(me.theme);
function fmt(v){if(typeof v==="string")return v;if(v instanceof Error)return v.stack||(v.name+": "+v.message);try{var s=JSON.stringify(v);return s===undefined?String(v):s;}catch(e){return String(v);}}
function line(level,args){try{post({kind:"log",level:level,text:slice.call(args).map(fmt).join(" ")});}catch(e){}}
function userLine(n){n=n-OFFSET;return n>0?n:undefined;}
function report(message,fileLine){try{post({kind:"error",message:String(message),line:fileLine?userLine(fileLine):undefined});}catch(e){}}
function stackLine(r){var m=r&&typeof r.stack==="string"?/about:srcdoc:(\\d+):\\d+/.exec(r.stack):null;return m?+m[1]:0;}
window.addEventListener("error",function(e){var er=e.error;report(e.message||(er&&er.name?er.name+": "+er.message:"Error"),e.lineno||stackLine(er));});
window.addEventListener("unhandledrejection",function(e){var r=e.reason;report("Unhandled rejection: "+(r instanceof Error?r.name+": "+r.message:fmt(r)),stackLine(r));});
["log","info","warn","error"].forEach(function(lv){var orig=console[lv];console[lv]=function(){line(lv,arguments);return orig.apply(console,arguments);};});
function tooDeep(v,max){var seen=new Set(),stack=[[v,1]];while(stack.length){var p=stack.pop(),x=p[0];if(!x||typeof x!=="object"||seen.has(x))continue;if(p[1]>max)return true;seen.add(x);for(var k in x)if(Object.prototype.hasOwnProperty.call(x,k))stack.push([x[k],p[1]+1]);}return false;}
function call(op,args){if(tooDeep(args,MAXDEPTH))return Promise.reject(new Error("adash."+op+": arguments nested too deep (max "+MAXDEPTH+" levels)"));return new Promise(function(resolve,reject){var id=++seq;
var t=setTimeout(function(){pending.delete(id);reject(new Error("adash."+op+": no answer in "+TIMEOUT/1000+"s"));},TIMEOUT);
pending.set(id,{resolve:resolve,reject:reject,t:t});
try{var m={kind:"req",id:id,op:op,args:args};if(inEcho)m.echo=true;post(m);}catch(e){clearTimeout(t);pending.delete(id);reject(new Error("adash."+op+": arguments must be plain JSON ("+e.message+")"));}});}
function fire(ev,payload){var echo=ev==="change"&&!!payload&&payload.self===true;handlers[ev].slice().forEach(function(cb){inEcho=echo;try{cb(payload);}catch(err){if(typeof reportError==="function")reportError(err);else setTimeout(function(){throw err;});}finally{inEcho=false;}});}
window.addEventListener("message",function(e){if(e.source!==P)return;var d=e.data;if(!d||d[TAG]!==1)return;
if(d.kind==="res"){var p=pending.get(d.id);if(!p)return;pending.delete(d.id);clearTimeout(p.t);if(d.ok)p.resolve(d.value);else p.reject(new Error(d.error));}
else if(d.kind==="self"&&d.self){Object.assign(me,d.self);setTheme(me.theme);}
else if(d.kind==="event"&&handlers[d.event]){if(d.event==="theme"){me.theme=d.payload;setTheme(d.payload);}else if(d.event==="resize"&&d.payload){me.w=d.payload.w;me.h=d.payload.h;}fire(d.event,d.payload);}});
function api(op){return function(){return call(op,slice.call(arguments));};}
function on(ev,cb){if(!handlers[ev])throw new Error('adash.on: unknown event "'+ev+'" (change, resize, theme)');if(typeof cb!=="function")throw new Error("adash.on: callback must be a function");handlers[ev].push(cb);return function(){off(ev,cb);};}
function off(ev,cb){var l=handlers[ev];if(!l)return;var i=l.indexOf(cb);if(i>=0)l.splice(i,1);}
var adash={list:api("list"),get:api("get"),create:api("create"),update:api("update"),remove:api("remove"),
addItem:api("addItem"),updateItem:api("updateItem"),removeItem:api("removeItem"),
state:Object.freeze({get:api("state.get"),set:api("state.set"),merge:api("state.merge")}),
on:on,off:off,log:function(){line("log",arguments);}};
Object.defineProperty(adash,"self",{get:function(){return Object.assign({},me);},enumerable:true});
Object.defineProperty(window,"adash",{value:Object.freeze(adash),enumerable:true});
})();`;

export interface SrcdocInput {
  html: string;
  js: string;
  self: CardSelf;
}

const isFullDocument = (html: string) => /<!doctype|<html[\s>]/i.test(html);

/** Agent JS inside an inline <script>: `</script` and `<!--` would end/confuse the element. Line count is kept. */
export function escapeInlineScript(js: string): string {
  return js.replace(/<\/(script)/gi, '<\\/$1').replace(/<!--/g, '<\\!--');
}

const LS_PS = /[\u2028\u2029]/g;
const jsonForScript = (v: unknown) =>
  JSON.stringify(v).replace(/</g, '\\u003c').replace(LS_PS, (c) => (c === '\u2028' ? '\\u2028' : '\\u2029'));

const USER_JS_MARK = '\u0000ADASH_USER_JS\u0000';
const OFFSET_MARK = '\u0000ADASH_OFFSET\u0000';

/**
 * Builds the srcdoc. Depends only on html/js (+ the self snapshot taken when the
 * code changes), so state writes and board changes never reload the card.
 */
export function buildSrcdoc({ html, js, self }: SrcdocInput): string {
  const init = { self, timeoutMs: SDK_TIMEOUT_MS, maxDepth: SDK_MAX_DEPTH };
  const runtime = RUNTIME.replace('__OFFSET__', OFFSET_MARK).replace('__INIT__', () => jsonForScript(init));
  const fragment = !isFullDocument(html);
  const userHtml = html.trim() ? html : '<div id="app"></div>';
  const style = `<style>${TOKENS_CSS}${fragment ? '\n' + BASE_CSS : ''}</style>`;
  const head = `<meta charset="utf-8"><meta name="color-scheme" content="light dark">${style}<script>${runtime}</script>`;
  const tail = `<script type="module">\n${USER_JS_MARK}\n</script>`;

  let doc: string;
  if (fragment) {
    doc = `<!doctype html><html data-theme="${self.theme}"><head>${head}</head><body>${userHtml}\n${tail}</body></html>`;
  } else {
    const h = /<head(\s[^>]*)?>/i.exec(userHtml);
    const r = /<html(\s[^>]*)?>/i.exec(userHtml);
    if (h) doc = userHtml.slice(0, h.index + h[0].length) + head + userHtml.slice(h.index + h[0].length);
    else if (r) doc = userHtml.slice(0, r.index + r[0].length) + `<head>${head}</head>` + userHtml.slice(r.index + r[0].length);
    else doc = head + userHtml;
    const end = doc.toLowerCase().lastIndexOf('</body>');
    doc = end === -1 ? doc + tail : doc.slice(0, end) + tail + doc.slice(end);
  }
  const at = doc.indexOf(USER_JS_MARK);
  // The user's line 1 is document line OFFSET + 1.
  const offset = (doc.slice(0, at).match(/\n/g) ?? []).length;
  return doc.replace(OFFSET_MARK, String(offset)).replace(USER_JS_MARK, () => escapeInlineScript(js));
}

export function themeOf(dark: boolean): Theme {
  return dark ? 'dark' : 'light';
}
