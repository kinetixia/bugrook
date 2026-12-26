#!/usr/bin/env node

// src/main.mjs
import { existsSync as existsSync3 } from "node:fs";
import { resolve, join as join6 } from "node:path";
import { parseArgs } from "node:util";

// src/session.mjs
async function session(site, launch2, work) {
  try {
    let browser = await launch2();
    try {
      return await work(browser);
    } finally {
      await browser.stop();
    }
  } finally {
    await site?.stop();
  }
}

// src/chrome.mjs
import { spawn, execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
var env = process.env, PLACES = {
  darwin: ["Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium"].map((n) => `/Applications/${n}.app/Contents/MacOS/${n}`),
  win32: [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean).flatMap((d) => ["Google\\Chrome\\Application\\chrome.exe", "Microsoft\\Edge\\Application\\msedge.exe", "BraveSoftware\\Brave-Browser\\Application\\brave.exe", "Chromium\\Application\\chrome.exe"].map((p) => join(d, p))),
  linux: ["/opt/pw-browsers/chromium"]
}, NAMES = ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser", "microsoft-edge", "brave-browser"];
function findBrowser(given = env.SENTINEL_BROWSER) {
  if (given) {
    if (existsSync(given)) return given;
    throw new Error(`No browser at ${given}`);
  }
  let hit = (PLACES[process.platform] ?? PLACES.linux).find((p) => existsSync(p));
  if (hit) return hit;
  if (process.platform === "linux") for (let n of NAMES) try {
    return execFileSync("which", [n], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
  } catch {
  }
  throw new Error("No Chrome, Edge, Brave or Chromium found. Install one, or give its path in SENTINEL_BROWSER.");
}
async function launch({ show = !1, width = 1280, height = 720, software = !1 } = {}) {
  let exe = findBrowser(), profile = await mkdtemp(join(tmpdir(), "sentinel-")), root = process.platform === "linux" && process.getuid?.() === 0, child = spawn(exe, [
    "--remote-debugging-pipe",
    `--user-data-dir=${profile}`,
    `--window-size=${width},${height + (show ? 90 : 0)}`,
    ...show ? [] : ["--headless=new"],
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-sync",
    "--disable-component-update",
    "--disable-background-networking",
    "--disable-default-apps",
    "--metrics-recording-only",
    "--password-store=basic",
    "--use-mock-keychain",
    "--disable-background-timer-throttling",
    "--disable-backgrounding-occluded-windows",
    "--disable-renderer-backgrounding",
    "--disable-features=CalculateNativeWinOcclusion,Translate,MediaRouter",
    "--autoplay-policy=no-user-gesture-required",
    "--mute-audio",
    "--ignore-gpu-blocklist",
    "--enable-unsafe-webgpu",
    "--js-flags=--expose-gc",
    ...software ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--use-webgpu-adapter=swiftshader"] : [],
    ...root ? ["--no-sandbox"] : [],
    "about:blank"
  ], { stdio: ["ignore", "ignore", "ignore", "pipe", "pipe"] }), waiting = /* @__PURE__ */ new Map(), listeners = /* @__PURE__ */ new Set(), last = 0, rest = [], dead = null, fail = (why) => {
    dead ??= new Error(why);
    for (let { reject } of waiting.values()) reject(dead);
    waiting.clear();
  };
  child.on("error", (e) => fail(`The browser did not start: ${e.message}`)), child.on("exit", (c) => fail(`The browser closed (${c ?? "killed"})`)), child.stdio[3].on("error", () => {
  }), child.stdio[4].on("data", (chunk) => {
    for (let at; (at = chunk.indexOf(0)) >= 0; chunk = chunk.subarray(at + 1)) {
      let msg = JSON.parse(Buffer.concat([...rest, chunk.subarray(0, at)]).toString("utf8"));
      rest = [];
      let w = msg.id && waiting.get(msg.id);
      if (w)
        waiting.delete(msg.id), msg.error ? w.reject(new Error(`${w.method}: ${msg.error.message}`)) : w.resolve(msg.result);
      else if (msg.method) for (let l of listeners) l(msg);
    }
    chunk.length && rest.push(chunk);
  });
  let send = (method, params = {}, sessionId) => dead ? Promise.reject(dead) : new Promise((resolve2, reject) => {
    let id = ++last;
    waiting.set(id, { resolve: resolve2, reject, method }), child.stdio[3].write(JSON.stringify({ id, method, params, sessionId }) + "\0");
  });
  return { tab: async () => {
    let { browserContextId } = await send("Target.createBrowserContext"), { targetId } = await send("Target.createTarget", { url: "about:blank", browserContextId, width, height }), { sessionId } = await send("Target.attachToTarget", { targetId, flatten: !0 }), on = /* @__PURE__ */ new Map(), mine = /* @__PURE__ */ new Set([sessionId]), hear = (m) => {
      if (mine.has(m.sessionId)) for (let f of on.get(m.method) ?? []) f(m.params, m.sessionId);
    };
    return listeners.add(hear), {
      send: (method, params, session3 = sessionId) => send(method, params, session3),
      on: (method, f) => {
        on.set(method, [...on.get(method) ?? [], f]);
      },
      adopt: (id) => mine.add(id),
      async run(expression) {
        let r = await send("Runtime.evaluate", { expression, awaitPromise: !0, returnByValue: !0 }, sessionId);
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
        return r.result.value;
      },
      async close() {
        listeners.delete(hear), await send("Target.disposeBrowserContext", { browserContextId }).catch(() => {
        });
      }
    };
  }, stop: async () => {
    if (!dead) {
      let gone = new Promise((r) => child.once("exit", r));
      send("Browser.close").catch(() => {
      }), await Promise.race([gone, new Promise((r) => setTimeout(r, 3e3))]), child.exitCode === null && child.kill("SIGKILL");
    }
    await rm(profile, { recursive: !0, force: !0, maxRetries: 5, retryDelay: 200 }).catch(() => {
    });
  }, exe };
}

// src/server.mjs
import { createServer } from "node:http";
import { createReadStream } from "node:fs";
import { realpath, stat } from "node:fs/promises";
import { extname, join as join2, sep } from "node:path";
var TYPES = { html: "text/html; charset=utf-8", js: "text/javascript", mjs: "text/javascript", css: "text/css", json: "application/json", wasm: "application/wasm", png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp", avif: "image/avif", gif: "image/gif", svg: "image/svg+xml", glb: "model/gltf-binary", gltf: "model/gltf+json", mp3: "audio/mpeg", ogg: "audio/ogg", wav: "audio/wav", mp4: "video/mp4", webm: "video/webm", woff2: "font/woff2", woff: "font/woff", ttf: "font/ttf" };
async function serve(dir, { isolate = !1 } = {}) {
  let root = await realpath(dir), server = createServer(async (q, s) => {
    try {
      let p = await realpath(join2(root, decodeURIComponent(new URL(q.url, "http://x").pathname)));
      if ((await stat(p)).isDirectory() && (p = await realpath(join2(p, "index.html"))), p !== root && !p.startsWith(root + sep)) throw 0;
      if (p.endsWith(".pack") && q.headers.range) {
        let size = (await stat(p)).size, match = /^bytes=(\d+)-(\d+)$/.exec(q.headers.range), start = Number(match?.[1]), end = Number(match?.[2]);
        if (!match || start > end || end >= size) return s.writeHead(416, { "Content-Range": "bytes */" + size }).end();
        s.writeHead(206, { "Accept-Ranges": "bytes", "Content-Range": `bytes ${start}-${end}/${size}`, "Content-Length": end - start + 1 }), createReadStream(p, { start, end }).on("error", () => s.destroy()).pipe(s);
        return;
      }
      s.writeHead(200, { "content-type": TYPES[extname(p).slice(1).toLowerCase()] ?? "application/octet-stream", "content-length": (await stat(p)).size, "cache-control": "no-store", ...isolate ? { "cross-origin-opener-policy": "same-origin", "cross-origin-embedder-policy": "credentialless" } : {} }), createReadStream(p).on("error", () => s.destroy()).pipe(s);
    } catch {
      s.writeHead(404).end();
    }
  });
  return await new Promise((ok, no) => server.once("error", no).listen(0, "127.0.0.1", ok)), { url: `http://127.0.0.1:${server.address().port}/`, stop: () => {
    server.closeAllConnections(), server.close();
  } };
}

// src/run.mjs
import { readFileSync } from "node:fs";

// text:sentinel-page
var sentinel_page_default = '(()=>{var C=[],_=new Map,Z=new Map,F=e=>{try{return e instanceof Error?`${e.name}: ${e.message}`:typeof e=="object"&&e?JSON.stringify(e)?.slice(0,300):String(e)}catch{return Object.prototype.toString.call(e)}};function ee(e,t,n=""){let r=`${e}|${t}|${n.split(`\n`).slice(1,3).join()}`,o=Z.get(r);if(o){o.times++;return}let i={kind:e,message:String(t).slice(0,500),stack:n.slice(0,4e3),frame:l.frame,times:1};Z.set(r,i),C.length<60&&C.push(i)}var te=e=>{globalThis.reportError(e)};function ne(){Error.stackTraceLimit=30,addEventListener("error",e=>{e.target&&e.target!==globalThis&&(e.target.src||e.target.href)||ee("error",e.error!==void 0&&e.error!==null?F(e.error):e.message,e.error?.stack??`\n    at ${e.filename}:${e.lineno}:${e.colno}`)},!0),addEventListener("unhandledrejection",e=>ee("promise",F(e.reason),e.reason?.stack??""));for(let e of["error","warn"]){let t=console[e];console[e]=function(...n){let r=n.map(F).join(" ").slice(0,600),o=`${e}|${r.replace(/\\d+/g,"#")}`,i=_.get(o);return i?i.times++:_.size<80&&_.set(o,{level:e,message:r,times:1,frame:l.frame,stack:new Error().stack??""}),t.apply(this,n)}}}var d=globalThis,m={now:performance.now.bind(performance),raf:d.requestAnimationFrame.bind(d),setTimeout:d.setTimeout.bind(d),clearTimeout:d.clearTimeout.bind(d)},l={step:1e3/60,now:0,frame:0,ran:0,twice:null},Ce=49734321,R=1e6,q=new Map,O=new Map,E={frames:0,site:""},Re=()=>{let e=Ce+=1831565813;return e=Math.imul(e^e>>>15,e|1),e^=e+Math.imul(e^e>>>7,e|61),((e^e>>>14)>>>0)/4294967296},N=(e,...t)=>{try{typeof e=="function"?e.apply(d,t):e?.handleEvent?.(...t)}catch(n){te(n)}},re=new MessageChannel,oe=[];re.port1.onmessage=()=>oe.shift()?.();var z=()=>new Promise(e=>{oe.push(e),re.port2.postMessage(0)}),se=e=>new Promise(t=>m.setTimeout(t,e));function ae({epoch:e}){let t=d.Date;t.now=()=>Math.floor(e+l.now),d.Date=new Proxy(t,{construct:(o,i,s)=>Reflect.construct(o,i.length?i:[e+l.now],s),apply:()=>new t(e+l.now).toString()}),performance.now=()=>l.now,Math.random=Re,d.requestAnimationFrame=o=>{if(E.watch&&!E.site)for(let i of O.values())i===o&&(E.seen=!0,E.stack??=new Error().stack);return O.set(++R,o),R},d.cancelAnimationFrame=o=>{O.delete(o)};let n=o=>(i,s=0,...a)=>{if(typeof i!="function")return m.setTimeout(i,s);let c=Math.max(1,+s||0);return q.set(++R,{at:l.now+c,every:o?Math.max(c,4):0,f:i,a}),R},r=o=>{q.delete(Number(o))||m.clearTimeout(o)};d.setTimeout=n(!1),d.setInterval=n(!0),d.clearTimeout=r,d.clearInterval=r,d.requestIdleCallback=o=>d.setTimeout(()=>o({didTimeout:!1,timeRemaining:()=>8}),1),d.cancelIdleCallback=r}function ie(){E.watch=!0}function ze(e){for(let t=0;t<5e3;t++){let n,r=null;for(let[o,i]of q)i.at<=e&&(!r||i.at<r.at)&&(r=i,n=o);if(!r)break;l.now=Math.max(l.now,r.at),r.every?r.at=l.now+r.every:q.delete(n),N(r.f,...r.a)}l.now=e}async function ce(e){for(let t=l.now+e;l.now<t;){l.now=Math.min(t,l.now+1e3);for(let[n,r]of[...q])r.at<=l.now&&(r.every?r.at=l.now+r.every:q.delete(n),N(r.f,...r.a));l.now%5e3<1e3&&await z()}}async function le(e){ze(l.now+l.step);let t=[...O.values()];O.clear(),E.seen=!1;for(let n of t)N(n,l.now);return E.watch&&(E.frames=E.seen?E.frames+1:0,E.frames>10&&(l.twice=E.stack)),e?.(),l.frame++,t.length&&l.ran++,await z(),t.length}var U=()=>O.size===0;var T={blind:!1,draws:0,contexts:new Set},X=new Set;function fe(){for(let e of[globalThis.HTMLCanvasElement,globalThis.OffscreenCanvas]){if(!e)continue;let t=e.prototype.getContext;e.prototype.getContext=function(n,...r){let o=t.call(this,n,...r);return o&&(X.add(this),/webgl/.test(n)&&T.contexts.add(o)),o}}for(let e of[globalThis.WebGLRenderingContext,globalThis.WebGL2RenderingContext])for(let t of["drawArrays","drawElements","drawArraysInstanced","drawElementsInstanced","drawRangeElements"]){let n=e?.prototype[t];n&&(e.prototype[t]=function(...r){if(T.draws++,!T.blind)return n.apply(this,r)})}}var H=()=>[...X].filter(e=>e.isConnected&&e.width*e.height>0).sort((e,t)=>t.width*t.height-e.width*e.height)[0];function ue(){let e=H();if(!e)return null;let t=document.createElement("canvas");t.width=32,t.height=18;let n=t.getContext("2d",{willReadFrequently:!0});X.delete(t);try{n.drawImage(e,0,0,32,18);let r=n.getImageData(0,0,32,18).data,o=255,i=0;for(let s=0;s<r.length;s+=4){let a=r[s+3]?(r[s]+r[s+1]+r[s+2])/3:0;o=Math.min(o,a),i=Math.max(i,a)}return{low:o,high:i,flat:i-o<3}}catch{return null}}var v={sockets:[],requests:[],hits:[]},W=e=>typeof e=="string"?e:{b64:btoa(Array.from(new Uint8Array(e instanceof ArrayBuffer?e:e.buffer.slice(e.byteOffset,e.byteOffset+e.byteLength)),t=>String.fromCharCode(t)).join(""))},Ae=e=>typeof e=="string"?e:Uint8Array.from(atob(e.b64),t=>t.charCodeAt(0)),pe=new WeakMap,$e=/vite-hmr|vite-ping/;function he(){let e=globalThis.WebSocket;e&&(globalThis.WebSocket=new Proxy(e,{construct(a,c,f){let p=Reflect.construct(a,c,f);if($e.test(String(c[1]??"")))return p;let x={ws:p,url:p.url,protocol:String(c[1]??""),log:[],opened:0,closed:null,born:m.now()};v.sockets.push(x);let g=p.send,b=(u,k)=>{x.log.length<2e4&&x.log.push([u,Math.round(m.now()),k])};return pe.set(p,u=>g.call(p,u)),p.send=function(u){try{u instanceof Blob?u.arrayBuffer().then(k=>b("out",W(k))):b("out",W(u))}catch{}return g.call(this,u)},p.addEventListener("open",()=>{x.opened=m.now()}),p.addEventListener("close",u=>{x.closed={at:m.now(),code:u.code,reason:u.reason}}),p.addEventListener("message",u=>{u.data instanceof Blob?u.data.arrayBuffer().then(k=>b("in",W(k))):b("in",W(u.data))}),p}}));let t=globalThis.fetch;v.fetch=t.bind(globalThis);let n=(a,c,f,p,x)=>{v.requests.length<2e3&&typeof p!="object"&&v.requests.push({method:a,url:new URL(c,location.href).href,headers:f,body:p??null,status:x,at:Math.round(m.now())})};globalThis.fetch=async function(a,c){let f=a instanceof Request?a:null,p=(c?.method??f?.method??"GET").toUpperCase(),x=Object.fromEntries(new Headers(c?.headers??f?.headers??{})),g=c?.body;g===void 0&&f&&p!=="GET"&&p!=="HEAD"&&(g=await f.clone().text().catch(()=>null)),g instanceof URLSearchParams&&(g=String(g),x["content-type"]??="application/x-www-form-urlencoded");let b=await t.apply(this??globalThis,arguments);try{n(p,f?.url??String(a),x,g,b.status)}catch{}return b};let{open:r,send:o,setRequestHeader:i}=XMLHttpRequest.prototype,s=new WeakMap;XMLHttpRequest.prototype.open=function(a,c,...f){return s.set(this,{m:String(a).toUpperCase(),u:c,h:{}}),r.call(this,a,c,...f.length?f:[!0])},XMLHttpRequest.prototype.setRequestHeader=function(a,c){let f=s.get(this);return f&&(f.h[a.toLowerCase()]=c),i.call(this,a,c)},XMLHttpRequest.prototype.send=function(a){let c=s.get(this);return c&&this.addEventListener("loadend",()=>{try{n(c.m,c.u,c.h,a,this.status)}catch{}}),o.call(this,a)},Object.defineProperty(globalThis,"__sentinelHit",{value:a=>{v.hits.push(String(a))}})}var de=(e,t)=>{let n=v.sockets[e];return!n||n.ws.readyState!==1?!1:(pe.get(n.ws)(Ae(t)),!0)},me=()=>{for(let e of v.sockets)e.ws.readyState<2&&e.ws.close()};function ge(){return v.sockets.map((e,t)=>({i:t,url:e.url,protocol:e.protocol,open:e.ws.readyState===1,closed:e.closed,log:e.log.splice(0)}))}async function we({method:e,url:t,headers:n={},body:r,bare:o}){try{let i=await v.fetch(t,{method:e,headers:n,body:e==="GET"||e==="HEAD"?void 0:r,credentials:o?"omit":"same-origin",cache:"no-store"});return{status:i.status,text:(await i.text()).slice(0,2e5)}}catch(i){return{status:0,text:String(i)}}}var w={version:"",scenes:new Set,renderers:new Set,camera:null};function xe(){let e=globalThis.__THREE_DEVTOOLS__??=new EventTarget;e.addEventListener("register",t=>{w.version=t.detail.revision}),e.addEventListener("observe",t=>{let n=t.detail;if(n.isScene)w.scenes.add(n);else if(typeof n.render=="function"){w.renderers.add(n);let r=n.render;n.render=function(o,i,...s){return o?.isScene&&i&&(!i.isOrthographicCamera||!w.camera)&&(w.camera=i,w.scenes.add(o)),r.call(this,o,i,...s)}}})}var ke=e=>{if(e===w.camera&&!e.name)return"the camera";let t=e;for(let n=0;t&&n<5;n++,t=t.parent)if(t.name)return t===e?t.name:`${e.type} in ${t.name}`;return`${e.type}${e.geometry?.type?` (${e.geometry.type})`:""}`};function L(e){let t=new Set;for(let n of w.scenes)n.traverse(r=>{t.has(r)||(t.add(r),e(r))});w.camera&&!t.has(w.camera)&&e(w.camera)}function A(e){let t=null;return L(n=>{t??=n.name===e||n.uuid===e?n:null}),t}var M={first:[],frame:-1,count:0},ye=new WeakMap,be={position:["x","y","z"],quaternion:["_x","_y","_z","_w"],scale:["x","y","z"]};function ve(){M.frame>=0&&M.frame!==l.frame||L(e=>{let t=null;for(let r in be)for(let o of be[r])!t&&!Number.isFinite(e[r][o])&&(t={part:r,key:o,value:String(e[r][o])});!t&&!e.matrixAutoUpdate&&!Number.isFinite(e.matrix.elements[12]+e.matrix.elements[0])&&(t={part:"matrix",key:"elements",value:"NaN"});let n=e.geometry?.attributes?.position;if(!t&&n?.array&&ye.get(n)!==n.version&&n.count<2e5){ye.set(n,n.version);let r=n.array.findIndex(o=>!Number.isFinite(o));r>=0&&(t={part:"geometry",key:`point ${Math.floor(r/(n.itemSize||3))}`,value:String(n.array[r])})}t&&(M.frame=l.frame,M.count++,M.first.length<5&&M.first.push({uuid:e.uuid,label:ke(e),...t}))})}var P=new Map;function Ee(){P.size>6e3||L(e=>{let t=e.matrixWorld.elements,n=e.quaternion,r=P.get(e),o=e.parent?t[12]:e.position.x,i=e.parent?t[13]:e.position.y,s=e.parent?t[14]:e.position.z;if(!r)return P.set(e,{x:o,y:i,z:s,q:[n._x,n._y,n._z,n._w],way:0,turn:0});r.way+=Math.hypot(o-r.x,i-r.y,s-r.z),r.x=o,r.y=i,r.z=s;let a=Math.min(1,Math.abs(n._x*r.q[0]+n._y*r.q[1]+n._z*r.q[2]+n._w*r.q[3]));a<1&&(r.turn+=2*Math.acos(a)),r.q=[n._x,n._y,n._z,n._w]})}var G=()=>P.clear();function Se(){return[...P].map(([t,n])=>({uuid:t.uuid,label:ke(t),way:n.way,turn:n.turn,at:[n.x,n.y,n.z],parent:t.parent?.uuid??""})).filter(t=>t.way>.01||t.turn>.01).sort((t,n)=>n.way-t.way).slice(0,1500)}function Te(){let e=1;return L(t=>{if(t.isMesh){let n=t.matrixWorld.elements,r=Math.hypot(n[12],n[13],n[14]);Number.isFinite(r)&&(e=Math.max(e,r))}}),e}function Me(e){let t=w.camera;return!t?.isPerspectiveCamera||!e?.clientHeight?null:{camera:t.aspect,canvas:e.clientWidth/e.clientHeight,w:e.clientWidth,h:e.clientHeight,window:[innerWidth,innerHeight]}}var h={hit:null,writers:new Map,first:void 0,last:void 0,seen:!1,reason:""},Le=null,V=!1,je=()=>new Error().stack??"";function De(e,t){if(Object.hasOwn(e,t))return t;if(Object.hasOwn(e,"_"+t))return"_"+t;let n=e;for(;n=Object.getPrototypeOf(n);)if(Object.hasOwn(n,t))return t;return t}function J({find:e,keys:t,test:n,frame:r}){let o;try{o=e()}catch(i){h.reason=String(i.message);return}if(!o||typeof o!="object"&&typeof o!="function"){h.reason="the value does not exist yet";return}if(o!==Le){if(Le=o,h.seen=!0,h.reason="",ArrayBuffer.isView(o)){h.reason="the value sits in a typed array, which cannot be watched";return}for(let i of t){let s=De(o,i),a=Object.getOwnPropertyDescriptor(o,s);if(a&&!a.configurable){h.reason=`${s} is sealed`;continue}let c=null;if(!a){let b=o;for(;b=Object.getPrototypeOf(b);){let u=Object.getOwnPropertyDescriptor(b,s);if(u){c=u;break}}}let f=a?.get??c?.get,p=a?.set??c?.set,x=f?void 0:o[s],g=()=>f?f.call(o):x;h.first??=g(),h.last=g(),n&&n(g())&&(h.hit??={key:i,before:void 0,value:String(g()),frame:r(),stack:"",born:!0}),Object.defineProperty(o,s,{configurable:!0,enumerable:a?.enumerable??!0,get:g,set(b){let u=g();if(f?p?.call(o,b):x=b,!V){V=!0;try{let k=g();if(h.last=k,n)!h.hit&&n(k)&&(h.hit={key:i,before:String(u),value:String(k),frame:r(),stack:je()});else if(!Object.is(k,u)){let K=je(),Q=K.split(`\n`).slice(2,14).join(`\n`),D=h.writers.get(Q);D?(D.times++,D.last=String(k)):h.writers.size<40&&h.writers.set(Q,{times:1,stack:K,from:String(u),first:String(k),last:String(k),frame:r()})}}finally{V=!1}}}})}}}var S=globalThis,I=new Set,$=new Map,Y=e=>{let t={since:m.now()};I.add(t);let n=()=>I.delete(t);return e.then(n,n),e},j=(e,t)=>{for(let n of t){let r=e?.[n];typeof r=="function"&&(e[n]=function(...o){let i=r.apply(this,o);return i?.then?Y(i):i})}};function qe(){j(S,["fetch","createImageBitmap"]),j(S.Response?.prototype,["arrayBuffer","blob","json","text"]),j(S.Blob?.prototype,["arrayBuffer","text"]),j(S.WebAssembly,["compile","instantiate","compileStreaming","instantiateStreaming"]),j(S.HTMLImageElement?.prototype,["decode"]),j(S.BaseAudioContext?.prototype,["decodeAudioData"]),j(S.FontFace?.prototype,["load"]);let e=XMLHttpRequest.prototype.send;XMLHttpRequest.prototype.send=function(...n){return Y(new Promise(r=>this.addEventListener("loadend",r,{once:!0}))),e.apply(this,n)};let t=Object.getOwnPropertyDescriptor(HTMLImageElement.prototype,"src");if(Object.defineProperty(HTMLImageElement.prototype,"src",{...t,set(n){n&&Y(new Promise(r=>{this.addEventListener("load",r,{once:!0}),this.addEventListener("error",r,{once:!0})})),t.set.call(this,n)}}),S.Worker){let n=S.Worker.prototype.postMessage;S.Worker=class extends S.Worker{constructor(...r){super(...r),$.set(this,{owed:0,silent:0}),this.addEventListener("message",()=>{let o=$.get(this);o.owed=0,o.silent=0})}},S.Worker.prototype.postMessage=function(...r){let o=$.get(this);return o&&(o.owed=m.now()),n.apply(this,r)}}}var Oe=()=>{let e=m.now(),t=0;for(let n of I)e-n.since<15e3?t++:I.delete(n);for(let n of $.values())n.owed&&n.silent<5&&(e-n.owed<60?t++:(n.owed=0,n.silent++));return t};async function _e(e=15e3){for(let t=m.now();Oe()&&m.now()-t<e;)await z(),Oe()&&await se(1)}var y=globalThis.__sentinelConfig;if(y&&globalThis.top===globalThis){let e=y.mode==="step";ne(),he(),e&&(ae(y),qe()),Ue(),fe(),xe(),y.fps&&(l.step=1e3/y.fps),T.blind=!!y.blind;for(let[s,a]of Object.entries(y.storage??{}))try{localStorage.setItem(s,a)}catch{}let t=y.trap?{find:()=>(A(y.trap.uuid)??A(y.trap.label)??(y.trap.label==="the camera"?w.camera:null))?.[y.trap.part]??null,keys:y.trap.keys,test:y.trap.any?null:s=>!Number.isFinite(s),frame:()=>l.frame}:null,n=!1,r=null,o={async play(s){let a=0;for(let c=0;c<s;c++){await _e(),t&&J(t);let f=c===s-1;a+=await le(()=>{f&&(r=ue())})?1:0,y.checks!==!1&&ve(),n&&Ee()}return{ran:a,draws:T.draws,frame:l.frame,asleep:U()}},start(){n=!0,ie(),G()},forget:G,who(s,a,c){t={find:s,keys:[a],test:c,frame:()=>l.frame},J(t)},object:A,get camera(){return w.camera},get scene(){return[...w.scenes][0]},look:(s,a)=>{(document.pointerLockElement??document.querySelector("canvas")??document.body).dispatchEvent(new MouseEvent("mousemove",{bubbles:!0,movementX:s,movementY:a,view:window}))},async away(s){B(!0),await ce(s),B(!1)},blur(){B(!0),B(!1)},lose(){let s=0;for(let a of T.contexts){let c=a.getExtension("WEBGL_lose_context");c&&!a.isContextLost()&&(c.loseContext(),i.push(c),s++)}return s},restore(){for(let s of i.splice(0))s.restoreContext()},blind(s){T.blind=s},async settle(){await new Promise(s=>m.raf(()=>m.raf(s)))},say:de,drop:me,news:ge,request:we,talk:()=>({requests:v.requests,hits:v.hits.splice(0)}),places:()=>{let s=[];return L(a=>{a.children.length<200&&s.push(a.position.x,a.position.y,a.position.z)}),s.slice(0,3e4)},sockets:()=>v.sockets.map(s=>({url:s.url,open:s.ws.readyState===1,code:s.closed?.code})),storage(){let s={};try{for(let a=0;a<localStorage.length;a++){let c=localStorage.key(a);s[c]=localStorage.getItem(c)}}catch{}return s},facts:()=>({errors:C,logs:[..._.values()],bad:M,twice:l.twice,frame:l.frame,asleep:e&&U(),travels:Se(),size:Te(),shape:Me(H()),picture:r,webgl:T.contexts.size,version:w.version,objects:(()=>{let s=0;return L(()=>s++),s})(),trap:{...h,first:String(h.first),last:String(h.last),writers:[...h.writers.values()].sort((s,a)=>a.times-s.times)},iframe:!H()&&document.querySelector("iframe")?.src||""})},i=[];Object.defineProperty(globalThis,"__sentinel",{value:o,enumerable:!1})}function B(e){Object.defineProperty(document,"hidden",{configurable:!0,get:()=>e}),Object.defineProperty(document,"visibilityState",{configurable:!0,get:()=>e?"hidden":"visible"}),e?(globalThis.dispatchEvent(new FocusEvent("blur")),document.dispatchEvent(new Event("visibilitychange",{bubbles:!0}))):(document.dispatchEvent(new Event("visibilitychange",{bubbles:!0})),globalThis.dispatchEvent(new FocusEvent("focus")))}function Ue(){let e=null,t=()=>document.dispatchEvent(new Event("pointerlockchange"));Object.defineProperty(Document.prototype,"pointerLockElement",{configurable:!0,get:()=>e}),Element.prototype.requestPointerLock=function(){return e=this,t(),Promise.resolve()},Document.prototype.exitPointerLock=function(){e=null,t()}}})();\n';

// src/run.mjs
var sleep = (ms) => new Promise((r) => setTimeout(r, ms)), KEYS = { Space: [" ", 32], Enter: ["Enter", 13], Escape: ["Escape", 27], Tab: ["Tab", 9], ShiftLeft: ["Shift", 16], ControlLeft: ["Control", 17], AltLeft: ["Alt", 18], ArrowLeft: ["ArrowLeft", 37], ArrowUp: ["ArrowUp", 38], ArrowRight: ["ArrowRight", 39], ArrowDown: ["ArrowDown", 40] }, key = (code2) => {
  let k = KEYS[code2] ?? (/^Key[A-Z]$/.test(code2) ? [code2[3].toLowerCase(), code2.charCodeAt(3)] : /^Digit\d$/.test(code2) ? [code2[5], code2.charCodeAt(5)] : null);
  if (!k) throw new Error(`Unknown key ${code2} in the route. Use names like KeyW, Digit1, ArrowUp, Space, Enter.`);
  return { code: code2, key: k[0], windowsVirtualKeyCode: k[1], ...k[0].length === 1 ? { text: k[0] } : {} };
};
function readRoute(file) {
  if (!file) return { seconds: 8, steps: [], ready: "" };
  let r;
  try {
    r = JSON.parse(readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`${file}: ${e.message}`);
  }
  let steps = [];
  for (let s of r.steps ?? []) {
    if (!(s.at >= 0)) throw new Error(`${file}: every step needs "at" in seconds: ${JSON.stringify(s)}`);
    if (s.hold)
      for (let k of [].concat(s.hold))
        key(k), steps.push({ at: s.at, down: k }, { at: s.at + (s.for ?? 0.1), up: k });
    else if (s.click || s.move || s.look || s.run || s.press || s.type !== void 0)
      s.press && key(s.press), steps.push(s);
    else throw new Error(`${file}: a step is one of hold, press, type, click, move, look, run: ${JSON.stringify(s)}`);
  }
  steps.sort((a, b) => a.at - b.at);
  let seconds = r.seconds ?? Math.max(8, (steps.at(-1)?.at ?? 0) + 2);
  if (!(seconds > 0 && seconds <= 120)) throw new Error(`${file}: "seconds" must be between 1 and 120`);
  return { seconds, steps, ready: r.ready ?? "" };
}
async function act(tab, s) {
  let mouse = (type, [x, y], o = {}) => tab.send("Input.dispatchMouseEvent", { type, x, y, button: "left", ...o });
  s.down && await tab.send("Input.dispatchKeyEvent", { type: "keyDown", ...key(s.down) }), s.up && await tab.send("Input.dispatchKeyEvent", { type: "keyUp", ...key(s.up), text: void 0 }), s.press && (await tab.send("Input.dispatchKeyEvent", { type: "keyDown", ...key(s.press) }), await tab.send("Input.dispatchKeyEvent", { type: "keyUp", ...key(s.press), text: void 0 })), s.type !== void 0 && await tab.send("Input.insertText", { text: String(s.type) }), s.move && await mouse("mouseMoved", s.move, { button: "none" }), s.click && (await mouse("mouseMoved", s.click, { button: "none" }), await mouse("mousePressed", s.click, { clickCount: 1 }), await mouse("mouseReleased", s.click, { clickCount: 1 })), s.look && await tab.run(`__sentinel.look(${+s.look[0]}, ${+s.look[1]})`), s.run && await tab.run(`(async () => { ${s.run} })()`);
}
var NeverReady = class extends Error {
};
async function open(browser, { url, route, view = {}, config = {}, gone = null, patience = 6e4, keepText = !1 }) {
  let tab = await browser.tab(), net = /* @__PURE__ */ new Map(), lastNet = Date.now(), started = 0, mode = config.mode ?? "step", fps = config.fps ?? 60;
  tab.on("Network.requestWillBeSent", (p) => {
    /^(data|blob):/.test(p.request.url) || p.type === "EventSource" || p.type === "Ping" || (started++, lastNet = Date.now(), net.set(p.requestId, { id: p.requestId, method: p.request.method, url: p.request.url, type: p.type, since: Date.now() }));
  }), tab.on("Network.responseReceived", (p) => {
    let r = net.get(p.requestId);
    r && Object.assign(r, { status: p.response.status, mime: p.response.mimeType, cookie: Object.keys(p.response.headers).some((k) => /^set-cookie$/i.test(k)) });
  });
  let over = (failed) => (p) => {
    let r = net.get(p.requestId);
    r && (r.done = !0, failed && !p.canceled && (r.failed = p.errorText), lastNet = Date.now());
  };
  tab.on("Network.loadingFinished", over(!1)), tab.on("Network.loadingFailed", over(!0)), tab.on("Page.javascriptDialogOpening", () => tab.send("Page.handleJavaScriptDialog", { accept: !0 }).catch(() => {
  })), tab.on("Fetch.requestPaused", (p, session3) => tab.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: 404, body: "" }, session3).catch(() => {
  })), tab.on("Target.attachedToTarget", (p) => {
    tab.adopt(p.sessionId), tab.send("Runtime.runIfWaitingForDebugger", {}, p.sessionId).catch(() => {
    });
  });
  let v = { width: 960, height: 540, ...view }, size = (w, h) => tab.send("Emulation.setDeviceMetricsOverride", { width: w, height: h, deviceScaleFactor: 1, mobile: !1 });
  await Promise.all([
    tab.send("Page.enable"),
    tab.send("Runtime.enable"),
    tab.send("Network.enable", keepText ? {} : { maxTotalBufferSize: 1e6, maxResourceBufferSize: 5e5 }),
    tab.send("Network.setBypassServiceWorker", { bypass: !0 }),
    tab.send("Target.setAutoAttach", { autoAttach: !0, waitForDebuggerOnStart: !0, flatten: !0 }),
    size(v.width, v.height),
    tab.send("Emulation.setFocusEmulationEnabled", { enabled: !0 }),
    gone && tab.send("Fetch.enable", { patterns: gone.map((g) => ({ urlPattern: g.replace(/[\\*?]/g, "\\$&") })) }),
    tab.send("Page.addScriptToEvaluateOnNewDocument", { source: `globalThis.__sentinelConfig=${JSON.stringify({ mode, epoch: 175e10, ...config })};
${sentinel_page_default}
delete globalThis.__sentinelConfig;
//# sourceURL=sentinel://page` })
  ]);
  let t0 = Date.now(), nav = await tab.send("Page.navigate", { url });
  if (nav.errorText) throw new Error(`Could not open ${url}: ${nav.errorText}`);
  let quiet = () => Date.now() - lastNet > 40 && ![...net.values()].some((r) => !r.done && Date.now() - r.since < 15e3), run = { tab, net, size, loadFrames: 0, url }, alive = async () => {
    for (let i = 0; i < 400; i++) {
      if (await tab.run('!!globalThis.__sentinel && document.readyState !== "loading"').catch(() => !1)) return;
      await sleep(50);
    }
    throw new NeverReady("The page never finished opening");
  };
  run.ready = async () => {
    await alive();
    let good = 0, seen = started, told = !route.ready;
    for (let end = Date.now() + patience; ; ) {
      if (Date.now() > end || run.loadFrames > 3600) throw new NeverReady(route.ready && !told ? `The "ready" condition of the route never came true: ${route.ready}` : 'The game never drew a frame. If it needs a click to start, put the click into the route and a "ready" condition that is true before it.');
      if (told || (told = await tab.run(`!!(${route.ready})`).catch(() => !1)), mode === "live") {
        if (told && Date.now() - lastNet > 300 && await tab.run('document.readyState === "complete"')) return;
        await sleep(50);
        continue;
      }
      if (!quiet()) {
        await sleep(10);
        continue;
      }
      let f = await tab.run("__sentinel.play(1)");
      if (run.loadFrames++, started !== seen ? (good = 0, seen = started) : told && f.ran && good++, good >= 20) break;
    }
    await tab.run("__sentinel.start()");
  };
  let total = Math.round(route.seconds * fps), at = 0, step = 0;
  return run.length = total, run.at = () => at, run.took = () => Date.now() - t0, run.play = async (to = total) => {
    for (; at < to; ) {
      for (; step < route.steps.length && Math.round(route.steps[step].at * fps) <= at; ) await act(tab, route.steps[step++]);
      let n = Math.min(step < route.steps.length ? Math.round(route.steps[step].at * fps) : 1 / 0, to, at + 60) - at;
      await tab.run(`__sentinel.play(${n})`), at += n;
    }
  }, run.more = async (n) => {
    for (let i = 0; i < n; i += 60) await tab.run(`__sentinel.play(${Math.min(60, n - i)})`);
  }, run.playLive = async () => {
    let t = Date.now();
    for (let s of route.steps) {
      let w = s.at * 1e3 - (Date.now() - t);
      w > 0 && await sleep(w), await act(tab, s);
    }
    await sleep(Math.max(0, route.seconds * 1e3 - (Date.now() - t)));
  }, run.picture = async () => (await tab.run("__sentinel.settle()"), Buffer.from((await tab.send("Page.captureScreenshot", { format: "png" })).data, "base64")), run.facts = () => tab.run("__sentinel.facts()"), run.close = () => tab.close(), run;
}

// src/play.mjs
import { createHash } from "node:crypto";
var plain = (m) => m.replace(/https?:\/\/[^\s"')]+/g, "URL").replace(/-?\d+(\.\d+)?/g, "#").slice(0, 160), idOf = (...p) => createHash("sha256").update(p.join("|")).digest("hex").slice(0, 6), round = (v) => Math.abs(v) >= 100 ? Math.round(v) : +v.toFixed(2), LEVEL = { broken: 0, wrong: 1, note: 2 };
async function session2(ctx, config = {}, more = {}, work = (r) => r.play()) {
  let r = await open(ctx.browser, { url: ctx.url, route: more.route ?? ctx.route, view: ctx.view, config: { blind: !0, ...config }, gone: more.gone, patience: ctx.patience });
  try {
    let never = "";
    try {
      await r.ready();
      let extra = await work(r);
      return { ...await r.facts(), extra, never, sent: r.net };
    } catch (e) {
      if (!(e instanceof NeverReady)) throw e;
      never = e.message;
    }
    return { ...await r.facts().catch(() => ({ errors: [], logs: [], bad: { first: [], count: 0 }, travels: [] })), never, sent: r.net };
  } finally {
    await r.close();
  }
}
function common(ctx, f, trial, when) {
  let out = [], known = ctx.known ?? /* @__PURE__ */ new Set(), alive = !f.never, frozen = alive && f.asleep && !ctx.calmAsleep;
  for (let e of f.errors) {
    let sig = `error ${plain(e.message)}`;
    if (known.has(sig)) continue;
    let minor = e.kind === "promise" && alive && !frozen;
    out.push({ sig, level: minor ? "wrong" : "broken", title: e.message, stack: e.stack, detail: [`${e.kind === "promise" ? "A promise failed and nobody handled it" : "Error"} ${when}, frame ${e.frame}${e.times > 1 ? `, ${e.times} times` : ""}.`, ...frozen ? ["The game loop stopped. The player sees a frozen picture."] : []] });
  }
  frozen && !f.errors.length && !known.has("frozen") && out.push({ sig: "frozen", level: "broken", title: "The game loop stops", detail: [`No new frame is asked for ${when}. No error was thrown.`] });
  for (let b of f.bad.first.slice(0, 1)) {
    let sig = `bad ${b.label} ${b.part}`;
    known.has(sig) || out.push({ sig, level: "broken", title: `${b.label}: ${b.part}${b.part === "geometry" ? ` (${b.key})` : "." + b.key.replace("_", "")} becomes ${b.value}`, bad: b, detail: [`First bad number in the scene ${when}, frame ${f.bad.frame}${f.bad.count > 1 ? `, together with ${f.bad.count - 1} more objects` : ""}. Whatever has such a ${b.part} disappears.`] });
  }
  f.twice && !known.has("twice") && out.push({ sig: "twice", level: "wrong", title: "The game loop runs more than once per frame", stack: f.twice, detail: ["It was started again without stopping the first one, so everything moves at a multiple of its speed."] });
  for (let p of out) p.trial = trial;
  return out;
}
var TRIALS = {
  // Nothing special. Errors here meet every player.
  calm: {
    say: "a calm run",
    go: (ctx, a, c) => session2(ctx, { ...c, blind: !!c.trap }, {}, async (r) => (await r.play(), { png: (await r.picture()).toString("base64") })),
    judge(ctx, a, f) {
      if (f.never) return [{ sig: "never", level: "broken", title: "The game does not start", detail: [f.never], trial: { name: "calm" } }, ...common(ctx, f, { name: "calm" }, "while loading")];
      let out = common(ctx, f, { name: "calm" }, "during normal play");
      for (let r of f.sent.values()) (r.status >= 400 || r.failed) && !/favicon|\.map(\?|$)|apple-touch/.test(r.url) && out.push({ sig: `lost ${new URL(r.url).pathname}`, level: "wrong", title: `${new URL(r.url).pathname} does not load`, detail: [`${r.method} ${r.url.slice(0, 200)}: ${r.status ?? r.failed}`], trial: { name: "calm" } });
      let s = f.shape;
      s && Math.abs(s.camera / s.canvas - 1) > 0.03 && out.push(stretched(s, "from the start", { name: "calm" })), f.picture?.flat && f.webgl && out.push({ sig: "flat", level: "note", title: "The picture has one single colour at the end of the route", detail: ["Look at .sentinel/view.png. The route may not reach the game, or nothing is drawn."], trial: { name: "calm" } });
      for (let l of f.logs) /^\[vite\]|download the react devtools/i.test(l.message) || out.push({ sig: `log ${plain(l.message)}`, level: "note", title: `console.${l.level}: ${l.message.slice(0, 200)}`, detail: l.times > 1 ? [`${l.times} times.`] : [], stack: l.stack, trial: { name: "calm" } });
      return out;
    }
  },
  // The same route on a slow and on a fast screen. Things must cover the same way.
  speed: {
    say: "screens with 30 and 120 frames per second",
    async go(ctx, a, c) {
      let slow = await session2(ctx, { ...c, fps: 30 }), fast = await session2(ctx, { ...c, fps: 120 });
      return { ...fast, slow, errors: [...slow.errors, ...fast.errors], bad: slow.bad.count ? slow.bad : fast.bad, never: slow.never || fast.never };
    },
    judge(ctx, a, f) {
      let trial = { name: "speed" }, out = common(ctx, f, trial, "at another frame rate"), hits = /* @__PURE__ */ new Map(), by = (l) => new Map(l.map((t) => [t.uuid, t])), slow = by(f.slow.travels), fast = by(f.travels), again = by(ctx.again.travels);
      for (let t of ctx.calm.travels) {
        let s = slow.get(t.uuid), q = fast.get(t.uuid), n = again.get(t.uuid);
        for (let what of ["way", "turn"]) {
          let base = t[what];
          if (!(base > (what === "way" ? 0.5 : 0.3)) || !n || Math.abs(n[what] / base - 1) > 0.02) continue;
          let lo = (s?.[what] ?? 0) / base, hi = (q?.[what] ?? 0) / base, full = lo > 0.4 && lo < 0.6 && hi > 1.7 && hi < 2.3, part = lo < 0.85 && hi > 1.15 || lo > 1.15 && hi < 0.85;
          (full || part) && hits.set(`${t.uuid} ${what}`, { t, what, lo, hi, full });
        }
      }
      for (let h of hits.values()) {
        if (hits.has(`${h.t.parent} ${h.what}`)) continue;
        let old = out.find((o) => o.group === `${h.what} ${h.full}`);
        if (old) {
          old.names.push(h.t.label);
          continue;
        }
        out.push({
          sig: `speed ${h.t.label} ${h.what}`,
          group: `${h.what} ${h.full}`,
          names: [h.t.label],
          level: h.full ? "wrong" : "note",
          trial,
          watch: { uuid: h.t.uuid, label: h.t.label, part: h.what === "way" ? "position" : "quaternion" },
          title: h.full ? `${h.t.label} ${h.what === "way" ? "moves" : "turns"} per frame, not per second` : `${h.t.label} ${h.what === "way" ? "moves" : "turns"} differently on fast and slow screens`,
          detail: [`The same route: ${Math.round(h.lo * 100)}% of the ${h.what === "way" ? "way" : "turn"} at 30 FPS, 100% at 60, ${Math.round(h.hi * 100)}% at 120.`]
        });
      }
      for (let o of out) o.names?.length > 1 && o.detail.push(`Also: ${[...new Set(o.names.slice(1))].slice(0, 6).join(", ")}${o.names.length > 7 ? ` and ${o.names.length - 7} more` : ""}.`);
      return out;
    }
  },
  // The player answers a message and comes back a minute later.
  away: {
    say: "a minute in another window",
    go: (ctx, a, c) => session2(ctx, c, {}, async (r) => {
      await r.play(Math.floor(r.length / 2)), await r.tab.run("__sentinel.away(60000)"), await r.play(), await r.more(60);
    }),
    judge(ctx, a, f) {
      let trial = { name: "away" }, out = common(ctx, f, trial, "after a minute in another window");
      if (f.never) return out;
      let calm = new Map(ctx.calm.travels.map((t) => [t.uuid, t])), far = 3 * ctx.calm.size + 50, lost = f.travels.filter((t) => {
        let c = calm.get(t.uuid);
        return c && Math.hypot(...t.at.map((v, i) => v - c.at[i])) > far;
      });
      if (lost.length) {
        let t = lost.find((x) => !lost.some((y) => y.uuid === x.parent)) ?? lost[0], c = calm.get(t.uuid);
        out.push({ sig: "thrown", level: "broken", title: `${t.label} is thrown out of the world`, watch: { uuid: t.uuid, label: t.label, part: "position" }, trial, detail: [`After a minute in another window it is at ${t.at.map(round).join(", ")} instead of around ${c.at.map(round).join(", ")}${lost.length > 1 ? `, with ${lost.length - 1} more objects` : ""}. The game takes the whole pause as one step. Limit the time of a frame, for example to 0.1 s.`] });
      }
      return out;
    }
  },
  // Windows never tell the game about a key that is let go in another window.
  stuck: {
    say: "leaving the window with a key held down",
    when: (ctx) => ctx.route.steps.some((s) => s.down),
    async go(ctx, a, c) {
      let first = ctx.route.steps.find((s) => s.down), route = { ...ctx.route, steps: ctx.route.steps.filter((s) => s.at <= first.at && !s.up) }, go = (up) => session2(ctx, c, { route }, async (r) => {
        if (await r.play(Math.min(r.length, Math.round((first.at + 0.5) * 60))), up) for (let s of route.steps) s.down && await act(r.tab, { up: s.down });
        await r.tab.run("__sentinel.blur()"), await r.more(120), await r.tab.run("__sentinel.forget()"), await r.more(60);
      }), free = await go(!0);
      return { ...await go(!1), free, key: first.down };
    },
    judge(ctx, a, f) {
      let trial = { name: "stuck" }, out = common(ctx, f, trial, "after leaving the window with a key held down");
      if (f.never) return out;
      let free = new Map(f.free.travels.map((t) => [t.uuid, t.way])), hit = f.travels.filter((t) => t.way > 0.2 && (free.get(t.uuid) ?? 0) < t.way * 0.2);
      if (hit.length) {
        let t = hit.find((x) => !hit.some((y) => y.uuid === x.parent)) ?? hit[0];
        out.push({ sig: "stuck", level: "wrong", title: "A held key stays down when the player leaves the window", trial, detail: [`${f.key} was held, the window lost focus, the key was let go elsewhere. ${t.label} keeps moving on its own. Forget all held keys on "blur".`] });
      }
      return out;
    }
  },
  // A phone turned around, or a window made smaller.
  resize: {
    say: "a window that changes its size",
    go: (ctx, a, c) => session2(ctx, c, {}, async (r) => {
      await r.play(Math.floor(r.length / 3));
      let before = (await r.facts()).shape;
      await r.size(420, 860), await sleep(150), await r.more(30);
      let after = (await r.facts()).shape;
      return await r.size(ctx.view?.width ?? 960, ctx.view?.height ?? 540), await sleep(150), await r.play(), { before, after };
    }),
    judge(ctx, a, f) {
      let trial = { name: "resize" }, out = common(ctx, f, trial, "after the window changed its size"), { before, after } = f.extra ?? {};
      if (!before || !after) return out;
      let fills = (s) => s.w >= s.window[0] * 0.98 && s.h >= s.window[1] * 0.98;
      return fills(before) && (!fills(after) || after.w > after.window[0] * 1.02 || after.h > after.window[1] * 1.02) ? out.push({ sig: "size", level: "wrong", title: "The picture does not follow the window", trial, detail: [`The window changed to ${after.window.join(" x ")}, the canvas stayed at ${after.w} x ${after.h}.`] }) : Math.abs(before.camera / before.canvas - 1) < 0.03 && Math.abs(after.camera / after.canvas - 1) > 0.03 && out.push(stretched(after, "after the window changed its size", trial)), out;
    }
  },
  // The graphics card is taken away for a moment. Phones do that whenever the game was in the background.
  graphics: {
    say: "a graphics card that is gone for a moment",
    when: (ctx) => ctx.calm.webgl > 0 && !ctx.calm.picture?.flat,
    go: (ctx, a, c) => session2(ctx, { ...c, blind: !1 }, {}, async (r) => {
      await r.play(Math.min(r.length, 60)), await r.tab.run("__sentinel.lose()"), await sleep(100), await r.more(20), await r.tab.run("__sentinel.restore()"), await sleep(200), await r.more(40);
    }),
    judge(ctx, a, f) {
      let trial = { name: "graphics" }, out = common(ctx, f, trial, "after the graphics card was gone for a moment");
      return !f.never && !f.errors.length && f.picture?.flat && out.push({ sig: "black", level: "broken", title: "The picture never comes back after the graphics card was gone", trial, detail: ['Phones take it away when the game is in the background. Listen to "webglcontextrestored" and build the picture again, or reload.'] }), out;
    }
  },
  // One file does not arrive.
  missing: {
    say: "files that do not arrive",
    each(ctx) {
      let kinds = {};
      return [...ctx.calm.sent.values()].filter((r) => r.method === "GET" && r.status === 200 && !/^(Document|Script|Stylesheet|WebSocket|Manifest)$/.test(r.type) && !/\.(m?js|ts|css|map)(\?|$)|favicon|\/@/.test(r.url)).filter((r) => {
        let e = new URL(r.url).pathname.split(".").pop();
        return (kinds[e] = (kinds[e] ?? 0) + 1) <= 2;
      }).slice(0, 6).map((r) => ({ url: r.url.replace(ctx.url, "") }));
    },
    go: (ctx, a, c) => session2({ ...ctx, patience: Math.min(ctx.patience, 15e3) }, c, { gone: [new URL(a.url, ctx.url).href] }),
    judge(ctx, a, f) {
      let name2 = a.url.split("?")[0].split("/").pop(), trial = { name: "missing", args: a };
      return f.never ? [{ sig: `never ${name2}`, level: "broken", title: `Without ${name2} the game never starts`, trial, detail: ["One lost file on a weak connection is enough. The player sees no explanation. Handle the failure: try again, use a stand-in or say what happened."], stack: f.errors[0]?.stack }] : common(ctx, f, trial, `when ${name2} does not arrive`).map((p) => ({ ...p, title: `${name2} missing: ${p.title}`, sig: `${name2} ${p.sig}` }));
    }
  },
  // A save from an older version, or one that was cut off.
  save: {
    say: "damaged saved data",
    each: (ctx) => Object.entries(ctx.storage ?? {}).slice(0, 5).flatMap(([key2, v]) => {
      let json = !1;
      try {
        json = typeof JSON.parse(v) == "object";
      } catch {
      }
      return (json ? [v.slice(0, Math.ceil(v.length / 2)), "null", "{}"] : ["", "undefined"]).map((bad, i) => ({ key: key2, bad: json ? ["cut in half", "null", "{}"][i] : ["empty", "undefined"][i], half: json && !i }));
    }),
    go: (ctx, a, c) => session2({ ...ctx, patience: Math.min(ctx.patience, 15e3) }, { ...c, storage: { [a.key]: a.half ? cut(ctx.storage[a.key]) : a.bad === "empty" ? "" : a.bad } }),
    judge(ctx, a, f) {
      let trial = { name: "save", args: a }, found = common(ctx, f, trial, `with "${a.key}" ${a.bad === "cut in half" || a.bad === "empty" ? a.bad : `set to ${a.bad}`}`);
      if (!f.never && !found.length) return [];
      let top = found[0];
      return [{ sig: `save ${a.key} ${a.bad}`, group: `save ${a.key}`, level: f.never || f.asleep ? "broken" : top.level, trial, stack: top?.stack, bad: top?.bad, title: f.never || f.asleep ? `With damaged saved data in "${a.key}" the game never starts again` : `Damaged saved data in "${a.key}" breaks the game`, detail: [`Saved value ${a.bad}: ${top?.title ?? f.never}`, "It stays broken on every visit until the player clears the browser data."] }];
    }
  },
  // The connection to the server breaks off.
  offline: {
    say: "a connection that breaks off",
    when: (ctx) => ctx.sockets?.length > 0,
    go: (ctx, a, c) => session2(ctx, c, {}, async (r) => {
      await r.play(Math.floor(r.length / 2));
      let n = (await r.tab.run("__sentinel.sockets()")).length;
      await r.tab.run("__sentinel.drop()"), await sleep(100);
      for (let i = 0; i < 12; i++)
        await r.more(60), await sleep(60);
      let s = await r.tab.run("__sentinel.sockets()");
      return { back: s.length > n && s.slice(n).some((x) => x.open) };
    }),
    judge(ctx, a, f) {
      let trial = { name: "offline" }, out = common(ctx, f, trial, "after the connection broke off");
      return !f.never && !f.extra?.back && out.push({ sig: "offline", level: "wrong", title: "After a broken connection the game never connects again", trial, detail: ["12 seconds of game time passed without a new connection. The player walks around alone and nothing counts."] }), out;
    }
  },
  // Somebody hits every key and clicks everywhere.
  mash: {
    say: "wild keys and clicks",
    each: () => [1, 2, 3].map((seed) => ({ seed })),
    go: (ctx, a, c) => session2(ctx, c, { route: a.steps ? { ...ctx.route, steps: a.steps, seconds: a.seconds } : wild(ctx, a.seed) }),
    judge: (ctx, a, f) => common(ctx, f, { name: "mash", args: a }, "while keys were hit wildly")
  }
}, cut = (v) => v.slice(0, Math.ceil(v.length / 2)), stretched = (s, when, trial) => ({ sig: "stretched", level: "wrong", title: `The picture is stretched ${when}`, trial, detail: [`The camera thinks the picture is ${s.camera.toFixed(2)} times as wide as high, the canvas is ${s.canvas.toFixed(2)}. Set camera.aspect and call updateProjectionMatrix() when the size changes.`] });
function wild(ctx, seed) {
  let s = seed * 7919, rnd = () => ((s = Math.imul(s ^ s >>> 15, 2246822519) + 2654435769 | 0) >>> 0) / 4294967296, pick = (l) => l[Math.floor(rnd() * l.length)], keys = ["KeyW", "KeyA", "KeyS", "KeyD", "Space", "ShiftLeft", "KeyE", "KeyF", "KeyR", "KeyQ", "KeyC", "Escape", "Enter", "Tab", "Digit1", "Digit2", "ArrowUp", "ArrowLeft", ...ctx.route.steps.flatMap((x) => x.down ?? x.press ?? [])], w = ctx.view?.width ?? 960, h = ctx.view?.height ?? 540, lead = ctx.route.steps.filter((x) => x.at < 0.5 && !x.down && !x.up), steps = [...lead];
  for (let t = 0.6; t < 9; t += 0.05 + rnd() * 0.25) {
    let k = pick(keys);
    rnd() < 0.2 ? steps.push({ at: t, click: [Math.round(rnd() * w), Math.round(rnd() * h)] }) : rnd() < 0.5 ? steps.push({ at: t, press: k }) : steps.push({ at: t, down: k }, { at: t + 0.1 + rnd(), up: k });
  }
  return { ...ctx.route, steps: steps.map((x) => ({ ...x, at: +x.at.toFixed(3) })).sort((a, b) => a.at - b.at), seconds: 11 };
}
async function shrink(ctx, p, say) {
  let steps = wild(ctx, p.trial.args.seed).steps, seconds = 11, tries = 0, lead = steps.filter((x) => x.at < 0.5), still = async (list2, secs) => {
    tries++;
    let a = { seed: p.trial.args.seed, steps: list2, seconds: secs }, f = await TRIALS.mash.go(ctx, a, {});
    return TRIALS.mash.judge(ctx, a, f).some((q) => q.sig === p.sig);
  }, list = steps.slice(lead.length);
  for (let size = Math.ceil(list.length / 2); size >= 1 && tries < 24; ) {
    let cutAny = !1;
    for (let i = list.length - size; i > -size && tries < 24; i -= size) {
      let rest = [...list.slice(0, Math.max(0, i)), ...list.slice(Math.max(0, i) + (i < 0 ? size + i : size))];
      rest.length < list.length && await still([...lead, ...rest], seconds) && (list = rest, cutAny = !0);
    }
    if (size === 1 && !cutAny) break;
    size = size === 1 ? 1 : Math.ceil(size / 2);
  }
  steps = [...lead, ...list], p.trial = { name: "mash", args: { seed: p.trial.args.seed, steps, seconds } }, p.detail.push(`Shortest way there: ${list.map((s) => s.click ? `click at ${s.click.join(", ")}` : s.press ? `press ${s.press}` : s.down ? `${s.down} down` : `${s.up} up`).join(", ") || "just wait"}.`);
}
async function explain(ctx, p) {
  let target = p.bad && ["position", "quaternion", "scale"].includes(p.bad.part) ? { uuid: p.bad.uuid, label: p.bad.label, part: p.bad.part, keys: { position: ["x", "y", "z"], quaternion: ["_x", "_y", "_z", "_w"], scale: ["x", "y", "z"] }[p.bad.part] } : p.watch ? { ...p.watch, any: !0, keys: p.watch.part === "position" ? ["x", "y", "z"] : ["_x", "_y", "_z", "_w"] } : null;
  if (target) {
    let t = (await (target.any ? session2(ctx, { trap: target }) : TRIALS[p.trial.name].go(ctx, p.trial.args ?? {}, { trap: target }))).trap;
    p.stack = target.any ? t?.writers[0]?.stack : t?.hit?.stack ?? p.stack, t?.hit?.born && p.detail.push("It is wrong from the moment the object is made."), p.stack && (p.wrote = !0);
  }
  p.at = p.stack ? await ctx.sources.mine(p.stack, 4) : [];
}
async function play(ctx, say, only) {
  let found = [], add = (list) => {
    for (let p of list) {
      p.id = idOf(p.sig, p.trial.name);
      let old = found.find((q) => q.sig === p.sig || p.group && q.group === p.group);
      old ? LEVEL[p.level] < LEVEL[old.level] && Object.assign(old, p) : found.push(p);
    }
  };
  say("Playing the route in peace ...");
  let calm = await TRIALS.calm.go(ctx, {}, {});
  if (ctx.calm = calm, ctx.calmAsleep = calm.asleep, ctx.known = /* @__PURE__ */ new Set(), add(TRIALS.calm.judge(ctx, {}, calm)), !calm.never) {
    ctx.known = new Set(found.map((p) => p.sig)), ctx.again = await session2(ctx, {}, {}, async (r) => (await r.play(), { storage: await r.tab.run("__sentinel.storage()"), sockets: await r.tab.run("__sentinel.sockets()") })), ctx.storage = ctx.again.extra?.storage, ctx.sockets = ctx.again.extra?.sockets;
    for (let [name2, t] of Object.entries(TRIALS)) {
      if (name2 === "calm" || only && !only.includes(name2) || t.when && !t.when(ctx)) continue;
      let list = t.each ? t.each(ctx) : [{}];
      if (list.length) {
        say(`Trying ${t.say} ...`);
        for (let a of list) {
          let f = await t.go(ctx, a, {});
          add(t.judge(ctx, a, f));
        }
      }
    }
  }
  let order = found.sort((a, b) => LEVEL[a.level] - LEVEL[b.level]), n = 0;
  for (let p of order)
    (p.level !== "note" && n++ < 12 || p.stack) && (p.trial.name === "mash" && p.level === "broken" && (say("Looking for the shortest way to that error ..."), await shrink(ctx, p, say)), await explain(ctx, p));
  return { found: order.map(({ stack, watch, names, bad, ...p }) => p), png: calm.extra?.png, facts: { version: calm.version, objects: calm.objects, webgl: calm.webgl, iframe: calm.iframe, travels: calm.travels.length, sockets: ctx.sockets?.map((s) => s.url) ?? [] }, tried: Object.keys(TRIALS).filter((n2) => (!only || only.includes(n2) || n2 === "calm") && !(TRIALS[n2].when && !calm.never && !TRIALS[n2].when(ctx))) };
}

// node_modules/@babel/parser/lib/index.js
var Position = class {
  constructor(line, col, index) {
    this.line = void 0, this.column = void 0, index !== void 0 && (this.index = void 0), this.line = line, this.column = col, index !== void 0 && (this.index = index);
  }
}, SourceLocation = class {
  start;
  end;
  filename;
  identifierName;
  constructor(start, end) {
    this.start = start, this.end = end;
  }
};
function createPositionWithColumnOffset(position, columnOffset) {
  let {
    line,
    column,
    index
  } = position;
  return new Position(line, column + columnOffset, index + columnOffset);
}
var code = "BABEL_PARSER_SOURCETYPE_MODULE_REQUIRED", ModuleErrors = {
  ImportMetaOutsideModule: {
    message: `import.meta may appear only with 'sourceType: "module"'`,
    code
  },
  ImportOutsideModule: {
    message: `'import' and 'export' may appear only with 'sourceType: "module"'`,
    code
  }
}, NodeDescriptions = {
  ArrayPattern: "array destructuring pattern",
  AssignmentExpression: "assignment expression",
  AssignmentPattern: "assignment expression",
  ArrowFunctionExpression: "arrow function expression",
  ConditionalExpression: "conditional expression",
  CatchClause: "catch clause",
  ForOfStatement: "for-of statement",
  ForInStatement: "for-in statement",
  ForStatement: "for-loop",
  FormalParameters: "function parameter list",
  Identifier: "identifier",
  ImportSpecifier: "import specifier",
  ImportDefaultSpecifier: "import default specifier",
  ImportNamespaceSpecifier: "import namespace specifier",
  ObjectPattern: "object destructuring pattern",
  ParenthesizedExpression: "parenthesized expression",
  RestElement: "rest element",
  UpdateExpression: {
    true: "prefix operation",
    false: "postfix operation"
  },
  VariableDeclarator: "variable declaration",
  YieldExpression: "yield expression"
}, toNodeDescription = (node) => node.type === "UpdateExpression" ? NodeDescriptions.UpdateExpression[`${node.prefix}`] : NodeDescriptions[node.type], StandardErrors = {
  AccessorIsGenerator: ({
    kind: kind2
  }) => `A ${kind2}ter cannot be a generator.`,
  ArgumentsInClass: "'arguments' is only allowed in functions and class methods.",
  AsyncFunctionInSingleStatementContext: "Async functions can only be declared at the top level or inside a block.",
  AwaitBindingIdentifier: "Can not use 'await' as identifier inside an async function.",
  AwaitBindingIdentifierInStaticBlock: "Can not use 'await' as identifier inside a static block.",
  AwaitExpressionFormalParameter: "'await' is not allowed in async function parameters.",
  AwaitUsingNotInAsyncContext: "'await using' is only allowed within async functions and at the top levels of modules.",
  AwaitNotInAsyncContext: "'await' is only allowed within async functions and at the top levels of modules.",
  BadGetterArity: "A 'get' accessor must not have any formal parameters.",
  BadSetterArity: "A 'set' accessor must have exactly one formal parameter.",
  BadSetterRestParameter: "A 'set' accessor function argument must not be a rest parameter.",
  ConstructorClassField: "Classes may not have a field named 'constructor'.",
  ConstructorClassPrivateField: "Classes may not have a private field named '#constructor'.",
  ConstructorIsAccessor: "Class constructor may not be an accessor.",
  ConstructorIsAsync: "Constructor can't be an async function.",
  ConstructorIsGenerator: "Constructor can't be a generator.",
  DeclarationMissingInitializer: ({
    kind: kind2
  }) => `Missing initializer in ${kind2} declaration.`,
  DecoratorArgumentsOutsideParentheses: "Decorator arguments must be moved inside parentheses: use '@(decorator(args))' instead of '@(decorator)(args)'.",
  DecoratorsBeforeAfterExport: "Decorators can be placed *either* before or after the 'export' keyword, but not in both locations at the same time.",
  DecoratorConstructor: "Decorators can't be used with a constructor. Did you mean '@dec class { ... }'?",
  DecoratorSemicolon: "Decorators must not be followed by a semicolon.",
  DecoratorStaticBlock: "Decorators can't be used with a static block.",
  DeferImportRequiresNamespace: 'Only `import defer * as x from "./module"` is valid.',
  DeferExportInvalidAll: '`export defer * from "./module"` is invalid. Explicitly list the re-exported names.',
  DeletePrivateField: "Deleting a private field is not allowed.",
  DestructureNamedImport: "ES2015 named imports do not destructure. Use another statement for destructuring after the import.",
  DuplicateConstructor: "Duplicate constructor in the same class.",
  DuplicateDefaultExport: "Only one default export allowed per module.",
  DuplicateExport: ({
    exportName
  }) => `\`${exportName}\` has already been exported. Exported identifiers must be unique.`,
  DuplicateProto: "Redefinition of __proto__ property.",
  DuplicateRegExpFlags: "Duplicate regular expression flag.",
  ElementAfterRest: "Rest element must be last element.",
  EscapedCharNotAnIdentifier: "Invalid Unicode escape.",
  ExportBindingIsString: ({
    localName,
    exportName,
    typeModifierIn
  }) => `A string literal cannot be used as an exported binding without \`from\`.
- Did you mean \`export ${typeModifierIn === "declaration" ? "type " : ""}{ ${typeModifierIn === "specifier" ? "type " : ""}'${localName}' as '${exportName}' } from 'some-module'\`?`,
  ExportDefaultFromAsIdentifier: "'from' is not allowed as an identifier after 'export default'.",
  FilteredNamespaceDuplicateName: ({
    name: name2
  }) => `Duplicate name '${name2}' in filtered namespace.`,
  FilteredNamespaceRename: "Names in a filtered namespace cannot be renamed using `as`.",
  FilteredNamespaceTypeModifier: "Names in a filtered namespace cannot have a type modifier.",
  ForInOfLoopInitializer: ({
    type
  }) => `'${type === "ForInStatement" ? "for-in" : "for-of"}' loop variable declaration may not have an initializer.`,
  ForInUsing: "For-in loop may not start with 'using' declaration.",
  ForOfAsync: "The left-hand side of a for-of loop may not be 'async'.",
  ForOfLet: "The left-hand side of a for-of loop may not start with 'let'.",
  GeneratorInSingleStatementContext: "Generators can only be declared at the top level or inside a block.",
  IllegalBreakContinue: ({
    type
  }) => `Unsyntactic ${type === "BreakStatement" ? "break" : "continue"}.`,
  IllegalLanguageModeDirective: "Illegal 'use strict' directive in function with non-simple parameter list.",
  IllegalReturn: "'return' outside of function.",
  ImportBindingIsString: ({
    importName
  }) => `A string literal cannot be used as an imported binding.
- Did you mean \`import { "${importName}" as foo }\`?`,
  ImportCallArity: ({
    phase,
    sync
  }) => `\`import${phase ? `.${phase}` : sync ? ".sync" : ""}()\` requires exactly one or two arguments.`,
  ImportCallNotNewExpression: ({
    phase,
    sync
  }) => `Cannot use new with import${phase ? `.${phase}` : sync ? ".sync" : ""}().`,
  ImportCallSpreadArgument: ({
    phase,
    sync
  }) => `\`...\` is not allowed in \`import${phase ? `.${phase}` : sync ? ".sync" : ""}()\`.`,
  IncompatibleRegExpUVFlags: "The 'u' and 'v' regular expression flags cannot be enabled at the same time.",
  InvalidBigIntLiteral: "Invalid BigIntLiteral.",
  InvalidCodePoint: "Code point out of bounds.",
  InvalidCoverDiscardElement: "'void' must be followed by an expression when not used in a binding position.",
  InvalidCoverInitializedName: "Invalid shorthand property initializer.",
  InvalidDigit: ({
    radix
  }) => `Expected number in radix ${radix}.`,
  InvalidEscapeSequence: "Bad character escape sequence.",
  InvalidEscapeSequenceTemplate: "Invalid escape sequence in template.",
  InvalidEscapedReservedWord: ({
    reservedWord
  }) => `Escape sequence in keyword ${reservedWord}.`,
  InvalidIdentifier: ({
    identifierName
  }) => `Invalid identifier ${identifierName}.`,
  InvalidLhs: ({
    ancestor
  }) => `Invalid left-hand side in ${toNodeDescription(ancestor)}.`,
  InvalidLhsBinding: ({
    ancestor
  }) => `Binding invalid left-hand side in ${toNodeDescription(ancestor)}.`,
  InvalidLhsOptionalChaining: ({
    ancestor
  }) => `Invalid optional chaining in the left-hand side of ${toNodeDescription(ancestor)}.`,
  InvalidOrMissingExponent: "Floating-point numbers require a valid exponent after the 'e'.",
  InvalidOrUnexpectedToken: ({
    unexpected
  }) => `Unexpected character '${unexpected}'.`,
  InvalidParenthesizedAssignment: "Invalid parenthesized assignment pattern.",
  InvalidPrivateFieldResolution: ({
    identifierName
  }) => `Private name #${identifierName} is not defined.`,
  InvalidPropertyBindingPattern: "Binding member expression.",
  InvalidRestAssignmentPattern: "Invalid rest operator's argument.",
  LabelRedeclaration: ({
    labelName
  }) => `Label '${labelName}' is already declared.`,
  LetInLexicalBinding: "'let' is disallowed as a lexically bound name.",
  LineTerminatorBeforeArrow: "No line break is allowed before '=>'.",
  MalformedRegExpFlags: "Invalid regular expression flag.",
  MissingClassName: "A class name is required.",
  MissingEqInAssignment: "Only '=' operator can be used for specifying default value.",
  MissingSemicolon: "Missing semicolon.",
  MissingPlugin: ({
    missingPlugin
  }) => `This experimental syntax requires enabling the parser plugin: ${missingPlugin.map((name2) => JSON.stringify(name2)).join(", ")}.`,
  MissingOneOfPlugins: ({
    missingPlugin
  }) => `This experimental syntax requires enabling one of the following parser plugin(s): ${missingPlugin.map((name2) => JSON.stringify(name2)).join(", ")}.`,
  MissingUnicodeEscape: "Expecting Unicode escape sequence \\uXXXX.",
  MixingCoalesceWithLogical: "Nullish coalescing operator(??) requires parens when mixing with logical operators.",
  ModuleAttributeInvalidValue: "Only string literals are allowed as module attribute values.",
  ModuleAttributesWithDuplicateKeys: ({
    key: key2
  }) => `Duplicate key "${key2}" is not allowed in module attributes.`,
  ModuleExportNameHasLoneSurrogate: ({
    surrogateCharCode
  }) => `An export name cannot include a lone surrogate, found '\\u${surrogateCharCode.toString(16)}'.`,
  ModuleExportUndefined: ({
    localName
  }) => `Export '${localName}' is not defined.`,
  MultipleDefaultsInSwitch: "Multiple default clauses.",
  NewlineAfterThrow: "Illegal newline after throw.",
  NoCatchOrFinally: "Missing catch or finally clause.",
  NumberIdentifier: "Identifier directly after number.",
  NumericSeparatorInEscapeSequence: "Numeric separators are not allowed inside unicode escape sequences or hex escape sequences.",
  ObsoleteAwaitStar: "'await*' has been removed from the async functions proposal. Use Promise.all() instead.",
  OptionalChainingNoNew: "Constructors in/after an Optional Chain are not allowed.",
  OptionalChainingNoTemplate: "Tagged Template Literals are not allowed in optionalChain.",
  OverrideOnConstructor: "'override' modifier cannot appear on a constructor declaration.",
  ParamDupe: "Argument name clash.",
  PatternHasAccessor: "Object pattern can't contain getter or setter.",
  PatternHasMethod: "Object pattern can't contain methods.",
  PrivateInExpectedIn: ({
    identifierName
  }) => `Private names are only allowed in property accesses (\`obj.#${identifierName}\`) or in \`in\` expressions (\`#${identifierName} in obj\`).`,
  PrivateNameRedeclaration: ({
    identifierName
  }) => `Duplicate private name #${identifierName}.`,
  RestTrailingComma: "Unexpected trailing comma after rest element.",
  SloppyFunction: "In non-strict mode code, functions can only be declared at top level or inside a block.",
  SloppyFunctionAnnexB: "In non-strict mode code, functions can only be declared at top level, inside a block, or as the body of an if statement.",
  SourcePhaseImportRequiresDefault: 'Only `import source x from "./module"` is valid.',
  StaticPrototype: "Classes may not have static property named prototype.",
  SuperCallNotNewExpression: "Cannot use new with super(...).",
  SuperNotAllowed: "`super()` is only valid inside a class constructor of a subclass. Maybe a typo in the method name ('constructor') or not extending another class?",
  SuperPrivateField: "Private fields can't be accessed on super.",
  TrailingDecorator: "Decorators must be attached to a class element.",
  UnexpectedArgumentPlaceholder: "Unexpected argument placeholder.",
  UnexpectedDigitAfterHash: "Unexpected digit after hash token.",
  UnexpectedImportExport: "'import' and 'export' may only appear at the top level.",
  UnexpectedKeyword: ({
    keyword
  }) => `Unexpected keyword '${keyword}'.`,
  UnexpectedLeadingDecorator: "Leading decorators must be attached to a class declaration.",
  UnexpectedLexicalDeclaration: "Lexical declaration cannot appear in a single-statement context.",
  UnexpectedNewTarget: "`new.target` can only be used in functions or class properties.",
  UnexpectedNumericSeparator: "A numeric separator is only allowed between two digits.",
  UnexpectedPrivateField: "Unexpected private name.",
  UnexpectedReservedWord: ({
    reservedWord
  }) => `Unexpected reserved word '${reservedWord}'.`,
  UnexpectedSuper: "'super' is only allowed in object methods and classes.",
  UnexpectedToken: ({
    expected,
    unexpected
  }) => `Unexpected token${unexpected ? ` '${unexpected}'.` : ""}${expected ? `, expected "${expected}"` : ""}`,
  UnexpectedTokenUnaryExponentiation: "Illegal expression. Wrap left hand side or entire exponentiation in parentheses.",
  UnexpectedUsingDeclaration: "Using declaration cannot appear in the top level when source type is `script` or in the bare case statement.",
  UnexpectedVoidPattern: "Unexpected void binding.",
  UnsupportedDecoratorExport: "A decorated export must export a class declaration.",
  UnsupportedDefaultExport: "Only expressions, functions or classes are allowed as the `default` export.",
  UnsupportedImport: "`import` can only be used in `import()` or `import.meta`.",
  UnsupportedMetaProperty: ({
    target,
    onlyValidPropertyName
  }) => `The only valid meta property for ${target} is ${target}.${onlyValidPropertyName}.`,
  UnsupportedParameterDecorator: "Decorators cannot be used to decorate parameters.",
  UnsupportedPropertyDecorator: "Decorators cannot be used to decorate object literal properties.",
  UnsupportedSuper: "'super' can only be used with function calls (i.e. super()) or in property accesses (i.e. super.prop or super[prop]).",
  UnterminatedComment: "Unterminated comment.",
  UnterminatedRegExp: "Unterminated regular expression.",
  UnterminatedString: "Unterminated string constant.",
  UnterminatedTemplate: "Unterminated template.",
  UsingDeclarationExport: "Using declaration cannot be exported.",
  UsingDeclarationHasBindingPattern: "Using declaration cannot have destructuring patterns.",
  VarRedeclaration: ({
    identifierName
  }) => `Identifier '${identifierName}' has already been declared.`,
  VoidPatternCatchClauseParam: "A void binding can not be the catch clause parameter. Use `try { ... } catch { ... }` if you want to discard the caught error.",
  VoidPatternInitializer: "A void binding may not have an initializer.",
  YieldBindingIdentifier: "Can not use 'yield' as identifier inside a generator.",
  YieldInParameter: "Yield expression is not allowed in formal parameters.",
  YieldNotInGeneratorFunction: "'yield' is only allowed within generator functions.",
  ZeroDigitNumericSeparator: "Numeric separator can not be used after leading 0."
}, StrictModeErrors = {
  StrictDelete: "Deleting local variable in strict mode.",
  StrictEvalArguments: ({
    referenceName
  }) => `Assigning to '${referenceName}' in strict mode.`,
  StrictEvalArgumentsBinding: ({
    bindingName
  }) => `Binding '${bindingName}' in strict mode.`,
  StrictFunction: "In strict mode code, functions can only be declared at top level or inside a block.",
  StrictNumericEscape: "The only valid numeric escape in strict mode is '\\0'.",
  StrictOctalLiteral: "Legacy octal literals are not allowed in strict mode.",
  StrictWith: "'with' in strict mode."
}, ParseExpressionErrors = {
  ParseExpressionEmptyInput: "Unexpected parseExpression() input: The input is empty or contains only comments.",
  ParseExpressionExpectsEOF: ({
    unexpected
  }) => `Unexpected parseExpression() input: The input should contain exactly one expression, but the first expression is followed by the unexpected character \`${String.fromCodePoint(unexpected)}\`.`
}, UnparenthesizedPipeBodyDescriptions = /* @__PURE__ */ new Set(["ArrowFunctionExpression", "AssignmentExpression", "ConditionalExpression", "YieldExpression"]), PipelineOperatorErrors = {
  PipeTopicRequiresHackPipes: 'Topic references are only supported when using the `"proposal": "hack"` version of the pipeline proposal.',
  PipeTopicUnbound: "Topic reference is unbound; it must be inside a pipe body.",
  PipeTopicUnconfiguredToken: ({
    token
  }) => `Invalid topic token ${token}. In order to use ${token} as a topic reference, the pipelineOperator plugin must be configured with { "proposal": "hack", "topicToken": "${token}" }.`,
  PipeTopicUnused: "Hack-style pipe body does not contain a topic reference; Hack-style pipes must use topic at least once.",
  PipeUnparenthesizedBody: ({
    type
  }) => `Hack-style pipe body cannot be an unparenthesized ${toNodeDescription({
    type
  })}; please wrap it in parentheses.`,
  PipelineUnparenthesized: "Cannot mix binary operator with solo-await F#-style pipeline. Please wrap the pipeline in parentheses."
}, FunctionBindErrors = {
  UnsupportedBind: "Binding should be performed on object property.",
  UnsupportedBindRHS: "The right-hand side of binding can not be super or import."
};
function defineHidden(obj, key2, value) {
  Object.defineProperty(obj, key2, {
    enumerable: !1,
    configurable: !0,
    value
  });
}
function toParseErrorConstructor({
  toMessage,
  code: code2,
  reasonCode,
  syntaxPlugin
}) {
  let hasMissingPlugin = reasonCode === "MissingPlugin" || reasonCode === "MissingOneOfPlugins";
  return function constructor(loc, pos, details) {
    let error = new SyntaxError();
    return error.code = code2, error.reasonCode = reasonCode, error.loc = loc, error.pos = pos, error.syntaxPlugin = syntaxPlugin, hasMissingPlugin && (error.missingPlugin = details.missingPlugin), defineHidden(error, "clone", function(overrides = {}) {
      let {
        line,
        column,
        index = pos
      } = overrides.loc ?? loc;
      return constructor(new Position(line, column), index, {
        ...details,
        ...overrides.details
      });
    }), defineHidden(error, "details", details), Object.defineProperty(error, "message", {
      configurable: !0,
      get() {
        let message = `${toMessage(details)} (${loc.line}:${loc.column})`;
        return this.message = message, message;
      },
      set(value) {
        Object.defineProperty(this, "message", {
          value,
          writable: !0
        });
      }
    }), error;
  };
}
function ParseErrorEnum(argument, syntaxPlugin) {
  if (Array.isArray(argument))
    return (parseErrorTemplates) => ParseErrorEnum(parseErrorTemplates, argument[0]);
  let ParseErrorConstructors = {};
  for (let reasonCode of Object.keys(argument)) {
    let template = argument[reasonCode], {
      message,
      ...rest
    } = typeof template == "string" ? {
      message: () => template
    } : typeof template == "function" ? {
      message: template
    } : template, toMessage = typeof message == "string" ? () => message : message;
    ParseErrorConstructors[reasonCode] = toParseErrorConstructor({
      code: "BABEL_PARSER_SYNTAX_ERROR",
      reasonCode,
      toMessage,
      ...syntaxPlugin ? {
        syntaxPlugin
      } : {},
      ...rest
    });
  }
  return ParseErrorConstructors;
}
var Errors = {
  ...ParseErrorEnum(ModuleErrors),
  ...ParseErrorEnum(StandardErrors),
  ...ParseErrorEnum(StrictModeErrors),
  ...ParseErrorEnum(ParseExpressionErrors),
  ...ParseErrorEnum`pipelineOperator`(PipelineOperatorErrors),
  ...ParseErrorEnum`functionBind`(FunctionBindErrors)
};
function createDefaultOptions() {
  return {
    sourceType: "script",
    sourceFilename: void 0,
    startIndex: 0,
    startColumn: 0,
    startLine: 1,
    allowAwaitOutsideFunction: !1,
    allowReturnOutsideFunction: !1,
    allowNewTargetOutsideFunction: !1,
    allowImportExportEverywhere: !1,
    allowSuperOutsideMethod: !1,
    allowUndeclaredExports: !1,
    allowYieldOutsideFunction: !1,
    plugins: [],
    strictMode: void 0,
    ranges: !1,
    locations: !0,
    tokens: !1,
    createImportExpressions: !0,
    createParenthesizedExpressions: !1,
    errorRecovery: !1,
    attachComment: !0,
    annexB: !0
  };
}
function getOptions(opts) {
  let options = createDefaultOptions();
  if (opts == null)
    return options;
  if (opts.annexB != null && opts.annexB !== !1)
    throw new Error("The `annexB` option can only be set to `false`.");
  for (let key2 of Object.keys(options))
    opts[key2] != null && (options[key2] = opts[key2]);
  if (options.startLine === 1)
    opts.startIndex == null && options.startColumn > 0 ? options.startIndex = options.startColumn : opts.startColumn == null && options.startIndex > 0 && (options.startColumn = options.startIndex);
  else if (opts.startColumn == null || opts.startIndex == null)
    throw new Error("With a `startLine > 1` you must also specify `startIndex` and `startColumn`.");
  if (options.sourceType === "commonjs") {
    if (opts.allowAwaitOutsideFunction != null)
      throw new Error("The `allowAwaitOutsideFunction` option cannot be used with `sourceType: 'commonjs'`.");
    if (opts.allowReturnOutsideFunction != null)
      throw new Error("`sourceType: 'commonjs'` implies `allowReturnOutsideFunction: true`, please remove the `allowReturnOutsideFunction` option or use `sourceType: 'script'`.");
    if (opts.allowNewTargetOutsideFunction != null)
      throw new Error("`sourceType: 'commonjs'` implies `allowNewTargetOutsideFunction: true`, please remove the `allowNewTargetOutsideFunction` option or use `sourceType: 'script'`.");
  }
  return options;
}
var estree = (superClass) => class extends superClass {
  createPosition(loc) {
    return new Position(loc.line, loc.column);
  }
  parse() {
    let file = super.parse();
    return this.optionFlags & 512 && (file.tokens = file.tokens.map(function(token) {
      let {
        start,
        end
      } = token.loc;
      return token.loc.start = new Position(start.line, start.column), token.loc.end = new Position(end.line, end.column), token;
    })), file;
  }
  parseRegExpLiteral({
    pattern,
    flags
  }) {
    let regex = null;
    try {
      regex = new RegExp(pattern, flags);
    } catch {
    }
    let node = this.estreeParseLiteral(regex);
    return node.regex = {
      pattern,
      flags
    }, node;
  }
  parseBigIntLiteral(value) {
    let bigInt;
    try {
      bigInt = BigInt(value);
    } catch {
      bigInt = null;
    }
    let node = this.estreeParseLiteral(bigInt);
    return node.bigint = node.value !== null ? String(node.value) : value, node;
  }
  estreeParseLiteral(value) {
    return this.parseLiteral(value, "Literal");
  }
  parseStringLiteral(value) {
    return this.estreeParseLiteral(value);
  }
  parseNumericLiteral(value) {
    return this.estreeParseLiteral(value);
  }
  parseNullLiteral() {
    return this.estreeParseLiteral(null);
  }
  parseBooleanLiteral(value) {
    return this.estreeParseLiteral(value);
  }
  estreeParseChainExpression(node, endNode) {
    let chain = this.startNodeAtNode(node);
    return chain.expression = node, this.finishNodeAtNode(chain, "ChainExpression", endNode);
  }
  directiveToStmt(directive) {
    let expression = directive.value;
    delete directive.value, this.castNodeTo(expression, "Literal"), expression.raw = expression.extra.raw, expression.value = expression.extra.expressionValue;
    let stmt = this.castNodeTo(directive, "ExpressionStatement");
    return stmt.expression = expression, stmt.directive = expression.extra.rawValue, delete expression.extra, stmt;
  }
  fillOptionalPropertiesForTSESLint(node) {
  }
  cloneEstreeStringLiteral(node) {
    let {
      start,
      end,
      loc,
      range,
      raw,
      value
    } = node, cloned = Object.create(node.constructor.prototype);
    return cloned.type = "Literal", cloned.start = start, cloned.end = end, cloned.loc = loc, cloned.range = range, cloned.raw = raw, cloned.value = value, cloned;
  }
  initFunction(node, isAsync) {
    super.initFunction(node, isAsync), node.expression = !1;
  }
  checkDeclaration(node) {
    node != null && this.isObjectProperty(node) ? this.checkDeclaration(node.value) : super.checkDeclaration(node);
  }
  getObjectOrClassMethodParams(method) {
    return method.value.params;
  }
  isValidDirective(stmt) {
    return stmt.type === "ExpressionStatement" && stmt.expression.type === "Literal" && typeof stmt.expression.value == "string" && !stmt.expression.extra?.parenthesized;
  }
  parseBlockBody(node, allowDirectives, topLevel, end) {
    let hasStrictModeDirective = super.parseBlockBody(node, allowDirectives, topLevel, end), directiveStatements = node.directives.map((d) => this.directiveToStmt(d));
    return node.body = directiveStatements.concat(node.body), delete node.directives, hasStrictModeDirective;
  }
  parsePrivateName() {
    let node = super.parsePrivateName();
    return this.convertPrivateNameToPrivateIdentifier(node);
  }
  convertPrivateNameToPrivateIdentifier(node) {
    let name2 = super.getPrivateNameSV(node);
    return delete node.id, node.name = name2, this.castNodeTo(node, "PrivateIdentifier");
  }
  isPrivateName(node) {
    return node.type === "PrivateIdentifier";
  }
  getPrivateNameSV(node) {
    return node.name;
  }
  parseLiteral(value, type) {
    let node = super.parseLiteral(value, type);
    return node.raw = node.extra.raw, delete node.extra, node;
  }
  parseFunctionBody(node, allowExpression, isMethod = !1) {
    super.parseFunctionBody(node, allowExpression, isMethod), node.expression = node.body.type !== "BlockStatement";
  }
  parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope = !1) {
    let funcNode = this.startNode();
    funcNode.kind = node.kind, funcNode = super.parseMethod(funcNode, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope), delete funcNode.kind;
    let {
      typeParameters
    } = node;
    typeParameters && (delete node.typeParameters, funcNode.typeParameters = typeParameters, this.resetStartLocationFromNode(funcNode, typeParameters));
    let valueNode = this.castNodeTo(funcNode, this.hasPlugin("typescript") && !funcNode.body ? "TSEmptyBodyFunctionExpression" : "FunctionExpression");
    return node.value = valueNode, type === "ClassPrivateMethod" && (node.computed = !1), this.hasPlugin("typescript") && node.abstract ? (delete node.abstract, this.finishNode(node, "TSAbstractMethodDefinition")) : type === "ObjectMethod" ? (node.kind === "method" && (node.kind = "init"), node.shorthand = !1, this.finishNode(node, "Property")) : this.finishNode(node, "MethodDefinition");
  }
  nameIsConstructor(key2) {
    return key2.type === "Literal" ? key2.value === "constructor" : super.nameIsConstructor(key2);
  }
  parseClassProperty(...args) {
    let propertyNode = super.parseClassProperty(...args);
    return propertyNode.abstract && this.hasPlugin("typescript") ? (delete propertyNode.abstract, this.castNodeTo(propertyNode, "TSAbstractPropertyDefinition")) : this.castNodeTo(propertyNode, "PropertyDefinition"), propertyNode;
  }
  parseClassPrivateProperty(...args) {
    let propertyNode = super.parseClassPrivateProperty(...args);
    return propertyNode.abstract && this.hasPlugin("typescript") ? this.castNodeTo(propertyNode, "TSAbstractPropertyDefinition") : this.castNodeTo(propertyNode, "PropertyDefinition"), propertyNode.computed = !1, propertyNode;
  }
  parseClassAccessorProperty(node) {
    let accessorPropertyNode = super.parseClassAccessorProperty(node);
    return accessorPropertyNode.abstract && this.hasPlugin("typescript") ? (delete accessorPropertyNode.abstract, this.castNodeTo(accessorPropertyNode, "TSAbstractAccessorProperty")) : this.castNodeTo(accessorPropertyNode, "AccessorProperty"), accessorPropertyNode;
  }
  parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors) {
    let node = super.parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors);
    return node && (node.kind = "init", this.castNodeTo(node, "Property")), node;
  }
  finishObjectProperty(node) {
    return node.kind = "init", this.finishNode(node, "Property");
  }
  isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding) {
    return type === "Property" ? "value" : super.isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding);
  }
  isAssignable(node, isBinding) {
    return node != null && this.isObjectProperty(node) ? this.isAssignable(node.value, isBinding) : super.isAssignable(node, isBinding);
  }
  toAssignable(node, isLHS = !1) {
    if (node != null && this.isObjectProperty(node)) {
      let {
        key: key2,
        value
      } = node;
      this.isPrivateName(key2) && this.classScope.usePrivateName(this.getPrivateNameSV(key2), key2.start), this.toAssignable(value, isLHS);
    } else
      super.toAssignable(node, isLHS);
  }
  toAssignableObjectExpressionProp(prop, isLast, isLHS) {
    prop.type === "Property" && (prop.kind === "get" || prop.kind === "set") ? this.raise(Errors.PatternHasAccessor, prop.key) : prop.type === "Property" && prop.method ? this.raise(Errors.PatternHasMethod, prop.key) : super.toAssignableObjectExpressionProp(prop, isLast, isLHS);
  }
  finishCallExpression(unfinished, optional) {
    let node = super.finishCallExpression(unfinished, optional);
    return node.callee.type === "Import" ? (this.castNodeTo(node, "ImportExpression"), node.source = node.arguments[0], node.options = node.arguments[1] ?? null, delete node.arguments, delete node.callee) : node.type === "OptionalCallExpression" ? this.castNodeTo(node, "CallExpression") : node.optional = !1, node;
  }
  parseExport(unfinished, decorators) {
    let exportStartLoc = this.state.lastTokStartLoc, node = super.parseExport(unfinished, decorators);
    switch (node.type) {
      case "ExportAllDeclaration":
        node.exported = null;
        break;
      case "ExportNamedDeclaration":
        node.specifiers.length === 1 && node.specifiers[0].type === "ExportNamespaceSpecifier" && !node.specifiers[0].exportsFilter && (this.castNodeTo(node, "ExportAllDeclaration"), node.exported = node.specifiers[0].exported, delete node.specifiers);
      case "ExportDefaultDeclaration":
        {
          let {
            declaration
          } = node;
          declaration?.type === "ClassDeclaration" && declaration.decorators?.length > 0 && declaration.start === node.start && this.resetStartLocation(node, exportStartLoc);
        }
        break;
    }
    return node;
  }
  stopParseSubscript(base, state) {
    let node = super.stopParseSubscript(base, state);
    return state.optionalChainMember ? this.estreeParseChainExpression(node, base) : node;
  }
  parseMember(base, startLoc, state, computed, optional) {
    let node = super.parseMember(base, startLoc, state, computed, optional);
    return node.type === "OptionalMemberExpression" ? this.castNodeTo(node, "MemberExpression") : node.optional = !1, node;
  }
  isOptionalMemberExpression(node) {
    return node.type === "ChainExpression" ? node.expression.type === "MemberExpression" : super.isOptionalMemberExpression(node);
  }
  hasPropertyAsPrivateName(node) {
    return node.type === "ChainExpression" && (node = node.expression), super.hasPropertyAsPrivateName(node);
  }
  isObjectProperty(node) {
    return node.type === "Property" && node.kind === "init" && !node.method;
  }
  isObjectMethod(node) {
    return node.type === "Property" && (node.method || node.kind === "get" || node.kind === "set");
  }
  castNodeTo(node, type) {
    let result = super.castNodeTo(node, type);
    return this.fillOptionalPropertiesForTSESLint(result), result;
  }
  cloneIdentifier(node) {
    let cloned = super.cloneIdentifier(node);
    return this.fillOptionalPropertiesForTSESLint(cloned), cloned;
  }
  cloneStringLiteral(node) {
    return node.type === "Literal" ? this.cloneEstreeStringLiteral(node) : super.cloneStringLiteral(node);
  }
  finishNode(node, type) {
    let result = super.finishNode(node, type);
    return this.fillOptionalPropertiesForTSESLint(result), result;
  }
}, beforeExpr = !0, startsExpr = !0, isLoop = !0, isAssign = !0, prefix = !0, postfix = !0, ExportedTokenType = class {
  label;
  keyword;
  beforeExpr;
  startsExpr;
  rightAssociative;
  isLoop;
  isAssign;
  prefix;
  postfix;
  binop;
  constructor(label, conf = {}) {
    this.label = label, this.keyword = conf.keyword, this.beforeExpr = !!conf.beforeExpr, this.startsExpr = !!conf.startsExpr, this.rightAssociative = !!conf.rightAssociative, this.isLoop = !!conf.isLoop, this.isAssign = !!conf.isAssign, this.prefix = !!conf.prefix, this.postfix = !!conf.postfix, this.binop = conf.binop != null ? conf.binop : null;
  }
}, keywords$1 = /* @__PURE__ */ new Map();
function createKeyword(name2, options = {}) {
  options.keyword = name2;
  let token = createToken(name2, options);
  return keywords$1.set(name2, token), token;
}
function createBinop(name2, binop) {
  return createToken(name2, {
    beforeExpr,
    binop
  });
}
var tokenTypeCounter = -1, tokenTypes = [], tokenLabels = [], tokenBinops = [], tokenBeforeExprs = [], tokenStartsExprs = [], tokenPrefixes = [];
function createToken(name2, options = {}) {
  return ++tokenTypeCounter, tokenLabels.push(name2), tokenBinops.push(options.binop ?? -1), tokenBeforeExprs.push(options.beforeExpr ?? !1), tokenStartsExprs.push(options.startsExpr ?? !1), tokenPrefixes.push(options.prefix ?? !1), tokenTypes.push(new ExportedTokenType(name2, options)), tokenTypeCounter;
}
function createKeywordLike(name2, options = {}) {
  return ++tokenTypeCounter, keywords$1.set(name2, tokenTypeCounter), tokenLabels.push(name2), tokenBinops.push(options.binop ?? -1), tokenBeforeExprs.push(options.beforeExpr ?? !1), tokenStartsExprs.push(options.startsExpr ?? !1), tokenPrefixes.push(options.prefix ?? !1), tokenTypes.push(new ExportedTokenType("name", options)), tokenTypeCounter;
}
var tt = {
  bracketL: createToken("[", {
    beforeExpr,
    startsExpr
  }),
  bracketR: createToken("]"),
  braceL: createToken("{", {
    beforeExpr,
    startsExpr
  }),
  braceBarL: createToken("{|", {
    beforeExpr,
    startsExpr
  }),
  braceR: createToken("}"),
  braceBarR: createToken("|}"),
  parenL: createToken("(", {
    beforeExpr,
    startsExpr
  }),
  parenR: createToken(")"),
  comma: createToken(",", {
    beforeExpr
  }),
  semi: createToken(";", {
    beforeExpr
  }),
  colon: createToken(":", {
    beforeExpr
  }),
  doubleColon: createToken("::", {
    beforeExpr
  }),
  dot: createToken("."),
  question: createToken("?", {
    beforeExpr
  }),
  questionDot: createToken("?."),
  arrow: createToken("=>", {
    beforeExpr
  }),
  template: createToken("template"),
  ellipsis: createToken("...", {
    beforeExpr
  }),
  backQuote: createToken("`", {
    startsExpr
  }),
  dollarBraceL: createToken("${", {
    beforeExpr,
    startsExpr
  }),
  templateTail: createToken("...`", {
    startsExpr
  }),
  templateNonTail: createToken("...${", {
    beforeExpr,
    startsExpr
  }),
  at: createToken("@"),
  hash: createToken("#", {
    startsExpr
  }),
  interpreterDirective: createToken("#!..."),
  eq: createToken("=", {
    beforeExpr,
    isAssign
  }),
  assign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  slashAssign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  xorAssign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  moduloAssign: createToken("_=", {
    beforeExpr,
    isAssign
  }),
  incDec: createToken("++/--", {
    prefix,
    postfix,
    startsExpr
  }),
  bang: createToken("!", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  tilde: createToken("~", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  doubleCaret: createToken("^^", {
    startsExpr
  }),
  doubleAt: createToken("@@", {
    startsExpr
  }),
  pipeline: createBinop("|>", 0),
  nullishCoalescing: createBinop("??", 1),
  logicalOR: createBinop("||", 1),
  logicalAND: createBinop("&&", 2),
  bitwiseOR: createBinop("|", 3),
  bitwiseXOR: createBinop("^", 4),
  bitwiseAND: createBinop("&", 5),
  equality: createBinop("==/!=/===/!==", 6),
  lt: createBinop("</>/<=/>=", 7),
  gt: createBinop("</>/<=/>=", 7),
  relational: createBinop("</>/<=/>=", 7),
  bitShift: createBinop("<</>>/>>>", 8),
  bitShiftL: createBinop("<</>>/>>>", 8),
  bitShiftR: createBinop("<</>>/>>>", 8),
  plusMin: createToken("+/-", {
    beforeExpr,
    binop: 9,
    prefix,
    startsExpr
  }),
  modulo: createToken("%", {
    binop: 10,
    startsExpr
  }),
  star: createToken("*", {
    binop: 10
  }),
  slash: createBinop("/", 10),
  exponent: createToken("**", {
    beforeExpr,
    binop: 11,
    rightAssociative: !0
  }),
  _in: createKeyword("in", {
    beforeExpr,
    binop: 7
  }),
  _instanceof: createKeyword("instanceof", {
    beforeExpr,
    binop: 7
  }),
  _break: createKeyword("break"),
  _case: createKeyword("case", {
    beforeExpr
  }),
  _catch: createKeyword("catch"),
  _continue: createKeyword("continue"),
  _debugger: createKeyword("debugger"),
  _default: createKeyword("default", {
    beforeExpr
  }),
  _else: createKeyword("else", {
    beforeExpr
  }),
  _finally: createKeyword("finally"),
  _function: createKeyword("function", {
    startsExpr
  }),
  _if: createKeyword("if"),
  _return: createKeyword("return", {
    beforeExpr
  }),
  _switch: createKeyword("switch"),
  _throw: createKeyword("throw", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _try: createKeyword("try"),
  _var: createKeyword("var"),
  _const: createKeyword("const"),
  _with: createKeyword("with"),
  _new: createKeyword("new", {
    beforeExpr,
    startsExpr
  }),
  _this: createKeyword("this", {
    startsExpr
  }),
  _super: createKeyword("super", {
    startsExpr
  }),
  _class: createKeyword("class", {
    startsExpr
  }),
  _extends: createKeyword("extends", {
    beforeExpr
  }),
  _export: createKeyword("export"),
  _import: createKeyword("import", {
    startsExpr
  }),
  _null: createKeyword("null", {
    startsExpr
  }),
  _true: createKeyword("true", {
    startsExpr
  }),
  _false: createKeyword("false", {
    startsExpr
  }),
  _typeof: createKeyword("typeof", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _void: createKeyword("void", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _delete: createKeyword("delete", {
    beforeExpr,
    prefix,
    startsExpr
  }),
  _do: createKeyword("do", {
    isLoop,
    beforeExpr
  }),
  _for: createKeyword("for", {
    isLoop
  }),
  _while: createKeyword("while", {
    isLoop
  }),
  _arguments: createKeywordLike("arguments", {
    startsExpr
  }),
  _as: createKeywordLike("as", {
    startsExpr
  }),
  _assert: createKeywordLike("assert", {
    startsExpr
  }),
  _async: createKeywordLike("async", {
    startsExpr
  }),
  _await: createKeywordLike("await", {
    startsExpr
  }),
  _defer: createKeywordLike("defer", {
    startsExpr
  }),
  _from: createKeywordLike("from", {
    startsExpr
  }),
  _get: createKeywordLike("get", {
    startsExpr
  }),
  _let: createKeywordLike("let", {
    startsExpr
  }),
  _meta: createKeywordLike("meta", {
    startsExpr
  }),
  _of: createKeywordLike("of", {
    startsExpr
  }),
  _sent: createKeywordLike("sent", {
    startsExpr
  }),
  _set: createKeywordLike("set", {
    startsExpr
  }),
  _source: createKeywordLike("source", {
    startsExpr
  }),
  _static: createKeywordLike("static", {
    startsExpr
  }),
  _struct: createKeywordLike("struct", {
    startsExpr
  }),
  _sync: createKeywordLike("sync", {
    startsExpr
  }),
  _using: createKeywordLike("using", {
    startsExpr
  }),
  _yield: createKeywordLike("yield", {
    startsExpr
  }),
  _asserts: createKeywordLike("asserts", {
    startsExpr
  }),
  _checks: createKeywordLike("checks", {
    startsExpr
  }),
  _exports: createKeywordLike("exports", {
    startsExpr
  }),
  _global: createKeywordLike("global", {
    startsExpr
  }),
  _implements: createKeywordLike("implements", {
    startsExpr
  }),
  _intrinsic: createKeywordLike("intrinsic", {
    startsExpr
  }),
  _infer: createKeywordLike("infer", {
    startsExpr
  }),
  _is: createKeywordLike("is", {
    startsExpr
  }),
  _mixins: createKeywordLike("mixins", {
    startsExpr
  }),
  _proto: createKeywordLike("proto", {
    startsExpr
  }),
  _require: createKeywordLike("require", {
    startsExpr
  }),
  _satisfies: createKeywordLike("satisfies", {
    startsExpr
  }),
  _keyof: createKeywordLike("keyof", {
    startsExpr
  }),
  _readonly: createKeywordLike("readonly", {
    startsExpr
  }),
  _unique: createKeywordLike("unique", {
    startsExpr
  }),
  _abstract: createKeywordLike("abstract", {
    startsExpr
  }),
  _declare: createKeywordLike("declare", {
    startsExpr
  }),
  _enum: createKeywordLike("enum", {
    startsExpr
  }),
  _module: createKeywordLike("module", {
    startsExpr
  }),
  _namespace: createKeywordLike("namespace", {
    startsExpr
  }),
  _interface: createKeywordLike("interface", {
    startsExpr
  }),
  _type: createKeywordLike("type", {
    startsExpr
  }),
  _opaque: createKeywordLike("opaque", {
    startsExpr
  }),
  name: createToken("name", {
    startsExpr
  }),
  placeholder: createToken("%%", {
    startsExpr
  }),
  string: createToken("string", {
    startsExpr
  }),
  num: createToken("num", {
    startsExpr
  }),
  bigint: createToken("bigint", {
    startsExpr
  }),
  regexp: createToken("regexp", {
    startsExpr
  }),
  privateName: createToken("#name", {
    startsExpr
  }),
  eof: createToken("eof"),
  jsxName: createToken("jsxName"),
  jsxText: createToken("jsxText", {
    beforeExpr
  }),
  jsxTagStart: createToken("jsxTagStart", {
    startsExpr
  }),
  jsxTagEnd: createToken("jsxTagEnd")
};
function tokenIsIdentifier(token) {
  return token >= 89 && token <= 132;
}
function tokenKeywordOrIdentifierIsKeyword(token) {
  return token <= 88;
}
function tokenIsKeywordOrIdentifier(token) {
  return token >= 54 && token <= 132;
}
function tokenIsLiteralPropertyName(token) {
  return token >= 54 && token <= 135;
}
function tokenComesBeforeExpression(token) {
  return tokenBeforeExprs[token];
}
function tokenCanStartExpression(token) {
  return tokenStartsExprs[token];
}
function tokenIsAssignment(token) {
  return token >= 25 && token <= 29;
}
function tokenIsFlowInterfaceOrTypeOrOpaque(token) {
  return token >= 128 && token <= 130;
}
function tokenIsLoop(token) {
  return token >= 86 && token <= 88;
}
function tokenIsKeyword(token) {
  return token >= 54 && token <= 88;
}
function tokenIsOperator(token) {
  return token >= 35 && token <= 55;
}
function tokenIsPostfix(token) {
  return token === 30;
}
function tokenIsPrefix(token) {
  return tokenPrefixes[token];
}
function tokenIsTSTypeOperator(token) {
  return token >= 120 && token <= 122;
}
function tokenIsTSDeclarationStart(token) {
  return token >= 123 && token <= 129;
}
function tokenLabelName(token) {
  return tokenLabels[token];
}
function tokenOperatorPrecedence(token) {
  return tokenBinops[token];
}
function tokenIsRightAssociative(token) {
  return token === 53;
}
function tokenIsTemplate(token) {
  return token >= 20 && token <= 21;
}
function getExportedToken(token) {
  return tokenTypes[token];
}
var TokContext = class {
  constructor(token, preserveSpace) {
    this.token = token, this.preserveSpace = !!preserveSpace;
  }
  token;
  preserveSpace;
}, types = {
  brace: new TokContext("{"),
  j_oTag: new TokContext("<tag"),
  j_cTag: new TokContext("</tag"),
  j_expr: new TokContext("<tag>...</tag>", !0)
}, bmpIdentifierStart = /[\p{ID_Start}\u0558\u058b\u058c\u088f\u0c5c\u0cdc\u208f\u209d-\u209f\ua7ce\ua7cf\ua7d2\ua7d4\ua7dd\ua7e2\ua7f1\uab6c\uab6d]/u, bmpIdentifier = /[\p{ID_Continue}\u0558\u058b\u058c\u088f\u0c5c\u0cdc\u208f\u209d-\u209f\ua7ce\ua7cf\ua7d2\ua7d4\ua7dd\ua7e2\ua7f1\uab6c\uab6d\u05c8\u05c9\u0b53\u0b54\u1acf-\u1af0]/u, supplementaryIdentifierStartCodes = [1979, 4, 385, 25, 1388, 2, 18, 21, 3100, 0, 678, 43, 22, 0, 1662, 0, 6, 10, 209, 310, 18458, 24, 3, 24, 287, 4, 6146, 7, 1239, 4, 47, 23, 96, 114, 14, 913, 15, 50, 8017, 5, 64, 0, 9534, 0, 2169, 5, 7, 86, 15, 6, 55, 50, 1729, 30, 2, 2, 2, 1, 2, 6, 3, 4, 10, 1, 53307, 5, 223, 0, 5764, 11, 21763, 4297, 39815, 11327], supplementaryIdentifierCodes = [3787, 4, 33, 11, 3173, 7, 633, 9, 7, 0, 45879, 1, 296, 2, 9, 1, 3, 0, 33, 1, 5218, 0, 3, 0, 8, 1, 6, 0];
function isInSupplementarySet(code2, set) {
  let pos = 65536;
  for (let i = 0, length = set.length; i < length; i += 2) {
    if (pos += set[i], pos > code2) return !1;
    if (pos += set[i + 1], pos >= code2) return !0;
  }
  return !1;
}
function isIdentifierStart(code2) {
  return code2 < 65 ? code2 === 36 : code2 <= 90 ? !0 : code2 < 97 ? code2 === 95 : code2 <= 122 ? !0 : code2 <= 65535 ? code2 >= 170 && bmpIdentifierStart.test(String.fromCharCode(code2)) : !isNaN(code2) && code2 <= 1114111 && (bmpIdentifierStart.test(String.fromCodePoint(code2)) || isInSupplementarySet(code2, supplementaryIdentifierStartCodes));
}
function isIdentifierChar(code2) {
  return code2 < 48 ? code2 === 36 : code2 < 58 ? !0 : code2 < 65 ? !1 : code2 <= 90 ? !0 : code2 < 97 ? code2 === 95 : code2 <= 122 ? !0 : code2 <= 65535 ? code2 >= 170 && bmpIdentifier.test(String.fromCharCode(code2)) : !isNaN(code2) && code2 <= 1114111 && (bmpIdentifier.test(String.fromCodePoint(code2)) || isInSupplementarySet(code2, supplementaryIdentifierStartCodes) || isInSupplementarySet(code2, supplementaryIdentifierCodes));
}
var reservedWords = {
  keyword: ["break", "case", "catch", "continue", "debugger", "default", "do", "else", "finally", "for", "function", "if", "return", "switch", "throw", "try", "var", "const", "while", "with", "new", "this", "super", "class", "extends", "export", "import", "null", "true", "false", "in", "instanceof", "typeof", "void", "delete"],
  strict: ["implements", "interface", "let", "package", "private", "protected", "public", "static", "yield"],
  strictBind: ["eval", "arguments"]
}, keywords = new Set(reservedWords.keyword), reservedWordsStrictSet = new Set(reservedWords.strict), reservedWordsStrictBindSet = new Set(reservedWords.strictBind);
function isReservedWord(word, inModule) {
  return inModule && word === "await" || word === "enum";
}
function isStrictReservedWord(word, inModule) {
  return isReservedWord(word, inModule) || reservedWordsStrictSet.has(word);
}
function isStrictBindOnlyReservedWord(word) {
  return reservedWordsStrictBindSet.has(word);
}
function isStrictBindReservedWord(word, inModule) {
  return isStrictReservedWord(word, inModule) || isStrictBindOnlyReservedWord(word);
}
function isKeyword(word) {
  return keywords.has(word);
}
function isIteratorStart(current, next, next2) {
  return current === 64 && next === 64 && isIdentifierStart(next2);
}
var reservedWordLikeSet = /* @__PURE__ */ new Set(["break", "case", "catch", "continue", "debugger", "default", "do", "else", "finally", "for", "function", "if", "return", "switch", "throw", "try", "var", "const", "while", "with", "new", "this", "super", "class", "extends", "export", "import", "null", "true", "false", "in", "instanceof", "typeof", "void", "delete", "implements", "interface", "let", "package", "private", "protected", "public", "static", "yield", "eval", "arguments", "enum", "await"]);
function canBeReservedWord(word) {
  return reservedWordLikeSet.has(word);
}
var Scope = class {
  flags = 0;
  names = /* @__PURE__ */ new Map();
  firstLexicalName = "";
  constructor(flags) {
    this.flags = flags;
  }
}, ScopeHandler = class {
  parser;
  scopeStack = [];
  inModule;
  undefinedExports = /* @__PURE__ */ new Map();
  constructor(parser, inModule) {
    this.parser = parser, this.inModule = inModule;
  }
  get inTopLevel() {
    return (this.currentScope().flags & 1) > 0;
  }
  get inFunction() {
    return (this.currentVarScopeFlags() & 2) > 0;
  }
  get allowSuper() {
    return (this.currentThisScopeFlags() & 16) > 0;
  }
  get allowDirectSuper() {
    return (this.currentThisScopeFlags() & 32) > 0;
  }
  get allowNewTarget() {
    return (this.currentThisScopeFlags() & 512) > 0;
  }
  get inClass() {
    return (this.currentThisScopeFlags() & 64) > 0;
  }
  get inClassAndNotInNonArrowFunction() {
    let flags = this.currentThisScopeFlags();
    return (flags & 64) > 0 && (flags & 2) === 0;
  }
  get inStaticBlock() {
    for (let i = this.scopeStack.length - 1; ; i--) {
      let {
        flags
      } = this.scopeStack[i];
      if (flags & 128)
        return !0;
      if (flags & 3779)
        return !1;
    }
  }
  get inNonArrowFunction() {
    return (this.currentThisScopeFlags() & 2) > 0;
  }
  get inBareCaseStatement() {
    return (this.currentScope().flags & 256) > 0;
  }
  get treatFunctionsAsVar() {
    return this.treatFunctionsAsVarInScope(this.currentScope());
  }
  createScope(flags) {
    return new Scope(flags);
  }
  enter(flags) {
    this.scopeStack.push(this.createScope(flags));
  }
  exit() {
    return this.scopeStack.pop().flags;
  }
  treatFunctionsAsVarInScope(scope) {
    return !!(scope.flags & 130 || !this.parser.inModule && scope.flags & 1);
  }
  declareName(name2, bindingType, loc) {
    let scope = this.currentScope();
    if (bindingType & 8 || bindingType & 16) {
      this.checkRedeclarationInScope(scope, name2, bindingType, loc);
      let type = scope.names.get(name2) || 0;
      bindingType & 16 ? type = type | 4 : (scope.firstLexicalName || (scope.firstLexicalName = name2), type = type | 2), scope.names.set(name2, type), bindingType & 8 && this.maybeExportDefined(scope, name2);
    } else if (bindingType & 4)
      for (let i = this.scopeStack.length - 1; i >= 0 && (scope = this.scopeStack[i], this.checkRedeclarationInScope(scope, name2, bindingType, loc), scope.names.set(name2, (scope.names.get(name2) || 0) | 1), this.maybeExportDefined(scope, name2), !(scope.flags & 3715)); --i)
        ;
    this.parser.inModule && scope.flags & 1 && this.undefinedExports.delete(name2);
  }
  maybeExportDefined(scope, name2) {
    this.parser.inModule && scope.flags & 1 && this.undefinedExports.delete(name2);
  }
  checkRedeclarationInScope(scope, name2, bindingType, loc) {
    this.isRedeclaredInScope(scope, name2, bindingType) && this.parser.raise(Errors.VarRedeclaration, loc, {
      identifierName: name2
    });
  }
  isRedeclaredInScope(scope, name2, bindingType) {
    if (!(bindingType & 1)) return !1;
    if (bindingType & 8)
      return scope.names.has(name2);
    let type = scope.names.get(name2) || 0;
    return bindingType & 16 ? (type & 2) > 0 || !this.treatFunctionsAsVarInScope(scope) && (type & 1) > 0 : (type & 2) > 0 && !(scope.flags & 8 && scope.firstLexicalName === name2) || !this.treatFunctionsAsVarInScope(scope) && (type & 4) > 0;
  }
  checkLocalExport(id) {
    let {
      name: name2
    } = id;
    this.scopeStack[0].names.has(name2) || this.undefinedExports.set(name2, id.start);
  }
  currentScope() {
    return this.scopeStack[this.scopeStack.length - 1];
  }
  currentVarScopeFlags() {
    for (let i = this.scopeStack.length - 1; ; i--) {
      let {
        flags
      } = this.scopeStack[i];
      if (flags & 3715)
        return flags;
    }
  }
  currentThisScopeFlags() {
    for (let i = this.scopeStack.length - 1; ; i--) {
      let {
        flags
      } = this.scopeStack[i];
      if (flags & 3779 && !(flags & 4))
        return flags;
    }
  }
}, FlowScope = class extends Scope {
  declareFunctions = /* @__PURE__ */ new Set();
}, FlowScopeHandler = class extends ScopeHandler {
  createScope(flags) {
    return new FlowScope(flags);
  }
  declareName(name2, bindingType, loc) {
    let scope = this.currentScope();
    if (bindingType & 2048) {
      this.checkRedeclarationInScope(scope, name2, bindingType, loc), this.maybeExportDefined(scope, name2), scope.declareFunctions.add(name2);
      return;
    }
    super.declareName(name2, bindingType, loc);
  }
  isRedeclaredInScope(scope, name2, bindingType) {
    if (super.isRedeclaredInScope(scope, name2, bindingType)) return !0;
    if (bindingType & 2048 && !scope.declareFunctions.has(name2)) {
      let type = scope.names.get(name2);
      return (type & 4) > 0 || (type & 2) > 0;
    }
    return !1;
  }
  checkLocalExport(id) {
    this.scopeStack[0].declareFunctions.has(id.name) || super.checkLocalExport(id);
  }
}, BaseParser = class {
  sawUnambiguousESM = !1;
  ambiguousScriptDifferentAst = !1;
  classHeritageStart = -1;
  noArrowAt = /* @__PURE__ */ new Set();
  sourceToOffsetPos(sourcePos) {
    return sourcePos + this.startIndex;
  }
  offsetToSourcePos(offsetPos) {
    return offsetPos - this.startIndex;
  }
  hasPlugin(pluginConfig) {
    if (typeof pluginConfig == "string")
      return this.plugins.has(pluginConfig);
    {
      let [pluginName, pluginOptions] = pluginConfig;
      if (!this.hasPlugin(pluginName))
        return !1;
      let actualOptions = this.plugins.get(pluginName);
      for (let key2 of Object.keys(pluginOptions))
        if (actualOptions?.[key2] !== pluginOptions[key2])
          return !1;
      return !0;
    }
  }
  getPluginOption(plugin, name2) {
    return this.plugins.get(plugin)?.[name2];
  }
};
function setTrailingComments(node, comments) {
  node.trailingComments === void 0 ? node.trailingComments = comments : node.trailingComments.unshift(...comments);
}
function setLeadingComments(node, comments) {
  node.leadingComments === void 0 ? node.leadingComments = comments : node.leadingComments.unshift(...comments);
}
function setInnerComments(node, comments) {
  node.innerComments === void 0 ? node.innerComments = comments : node.innerComments.unshift(...comments);
}
function adjustInnerComments(node, elements, commentWS) {
  let lastElement = null, i = elements.length;
  for (; lastElement === null && i > 0; )
    lastElement = elements[--i];
  lastElement === null || lastElement.start > commentWS.start ? setInnerComments(node, commentWS.comments) : setTrailingComments(lastElement, commentWS.comments);
}
var CommentsParser = class extends BaseParser {
  addComment(comment) {
    this.filename && (comment.loc.filename = this.filename);
    let {
      commentsLen
    } = this.state;
    this.comments.length !== commentsLen && (this.comments.length = commentsLen), this.comments.push(comment), this.state.commentsLen++;
  }
  processComment(node) {
    let {
      commentStack
    } = this.state, commentStackLength = commentStack.length;
    if (commentStackLength === 0) return;
    let i = commentStackLength - 1, lastCommentWS = commentStack[i];
    lastCommentWS.start === node.end && (lastCommentWS.leadingNode = node, i--);
    let nodeStart = node.start;
    for (; i >= 0; i--) {
      let commentWS = commentStack[i], commentEnd = commentWS.end;
      if (commentEnd > nodeStart)
        commentWS.containingNode = node, this.finalizeComment(commentWS), commentStack.splice(i, 1);
      else {
        commentEnd === nodeStart && (commentWS.trailingNode = node);
        break;
      }
    }
  }
  finalizeComment(commentWS) {
    let {
      comments
    } = commentWS;
    if (commentWS.leadingNode !== null || commentWS.trailingNode !== null)
      commentWS.leadingNode !== null && setTrailingComments(commentWS.leadingNode, comments), commentWS.trailingNode !== null && setLeadingComments(commentWS.trailingNode, comments);
    else {
      let node = commentWS.containingNode, commentStart = commentWS.start;
      if (this.input.charCodeAt(this.offsetToSourcePos(commentStart) - 1) === 44)
        switch (node.type) {
          case "ObjectExpression":
          case "ObjectPattern":
            adjustInnerComments(node, node.properties, commentWS);
            break;
          case "CallExpression":
          case "NewExpression":
          case "OptionalCallExpression":
            adjustInnerComments(node, node.arguments, commentWS);
            break;
          case "ImportExpression":
            adjustInnerComments(node, [node.source, node.options ?? null], commentWS);
            break;
          case "FunctionDeclaration":
          case "FunctionExpression":
          case "ArrowFunctionExpression":
          case "ObjectMethod":
          case "ClassMethod":
          case "ClassPrivateMethod":
          case "TSTypeParameterDeclaration":
            adjustInnerComments(node, node.params, commentWS);
            break;
          case "ArrayExpression":
          case "ArrayPattern":
            adjustInnerComments(node, node.elements, commentWS);
            break;
          case "ExportNamedDeclaration":
          case "ImportDeclaration":
            adjustInnerComments(node, node.specifiers, commentWS);
            break;
          case "ImportNamespaceSpecifier":
          case "ExportNamespaceSpecifier":
            adjustInnerComments(node, node.exportsFilter ?? [], commentWS);
            break;
          case "TSEnumBody":
            adjustInnerComments(node, node.members, commentWS);
            break;
          case "TSInterfaceBody":
            adjustInnerComments(node, node.body, commentWS);
            break;
          default:
            setInnerComments(node, comments);
        }
      else
        setInnerComments(node, comments);
    }
  }
  finalizeRemainingComments() {
    let {
      commentStack
    } = this.state;
    for (let i = commentStack.length - 1; i >= 0; i--)
      this.finalizeComment(commentStack[i]);
    this.state.commentStack = [];
  }
  resetPreviousNodeTrailingComments(node) {
    let {
      commentStack
    } = this.state, {
      length
    } = commentStack;
    if (length === 0) return;
    let commentWS = commentStack[length - 1];
    commentWS.leadingNode === node && (commentWS.leadingNode = null);
  }
  replaceNodeInPendingComments(oldNode, newNode) {
    for (let commentWS of this.state.commentStack)
      commentWS.leadingNode === oldNode && (commentWS.leadingNode = newNode), commentWS.trailingNode === oldNode && (commentWS.trailingNode = newNode);
  }
  takeSurroundingComments(node, start, end) {
    let {
      commentStack
    } = this.state, commentStackLength = commentStack.length;
    if (commentStackLength === 0) return;
    let i = commentStackLength - 1;
    for (; i >= 0; i--) {
      let commentWS = commentStack[i], commentEnd = commentWS.end;
      if (commentWS.start === end)
        commentWS.leadingNode = node;
      else if (commentEnd === start)
        commentWS.trailingNode = node;
      else if (commentEnd < start)
        break;
    }
  }
}, lineBreakG = /\r\n|[\r\n\u2028\u2029]/g;
function isNewLine(code2) {
  switch (code2) {
    case 10:
    case 13:
    case 8232:
    case 8233:
      return !0;
    default:
      return !1;
  }
}
function hasNewLine(input, start, end) {
  for (let i = start; i < end; i++)
    if (isNewLine(input.charCodeAt(i)))
      return !0;
  return !1;
}
var skipWhiteSpace = /(?:\s|\/\/.*|\/\*[^]*?\*\/)*/g, skipWhiteSpaceAnnexB = /(?:[^\S\n\r\u2028\u2029]|\/\*.*?\*\/)*(?:(?!-->)(?:\s|\/\/.*|\/\*[^]*?\*\/|<!--.*|-->.*)*)?/g, skipWhiteSpaceInLine = /(?:[^\S\n\r\u2028\u2029]|\/\/.*|\/\*.*?\*\/)*/g;
function isWhitespace(code2) {
  switch (code2) {
    case 9:
    case 11:
    case 12:
    case 32:
    case 160:
    case 5760:
    case 8192:
    case 8193:
    case 8194:
    case 8195:
    case 8196:
    case 8197:
    case 8198:
    case 8199:
    case 8200:
    case 8201:
    case 8202:
    case 8239:
    case 8287:
    case 12288:
    case 65279:
      return !0;
    default:
      return !1;
  }
}
var State = class _State {
  flags = 1024;
  get strict() {
    return (this.flags & 1) > 0;
  }
  set strict(v) {
    v ? this.flags |= 1 : this.flags &= -2;
  }
  startIndex;
  curLine;
  lineStart;
  startLoc;
  endLoc;
  init({
    strictMode,
    sourceType,
    startIndex,
    startLine,
    startColumn
  }) {
    this.strict = strictMode === !1 ? !1 : strictMode === !0 ? !0 : sourceType === "module", this.startIndex = startIndex, this.curLine = startLine, this.lineStart = -startColumn, this.startLoc = this.endLoc = new Position(startLine, startColumn, startIndex);
  }
  errors = [];
  noArrowParamsConversionAt = [];
  tsArrowReturnTypeRestrictionAt = -1;
  regExpAllowedAt = -1;
  get canStartArrow() {
    return (this.flags & 2) > 0;
  }
  set canStartArrow(v) {
    v ? this.flags |= 2 : this.flags &= -3;
  }
  get inType() {
    return (this.flags & 4) > 0;
  }
  set inType(v) {
    v ? this.flags |= 4 : this.flags &= -5;
  }
  get noAnonFunctionType() {
    return (this.flags & 8) > 0;
  }
  set noAnonFunctionType(v) {
    v ? this.flags |= 8 : this.flags &= -9;
  }
  get hasFlowComment() {
    return (this.flags & 16) > 0;
  }
  set hasFlowComment(v) {
    v ? this.flags |= 16 : this.flags &= -17;
  }
  get isAmbientContext() {
    return (this.flags & 32) > 0;
  }
  set isAmbientContext(v) {
    v ? this.flags |= 32 : this.flags &= -33;
  }
  get inAbstractClass() {
    return (this.flags & 64) > 0;
  }
  set inAbstractClass(v) {
    v ? this.flags |= 64 : this.flags &= -65;
  }
  get inDisallowConditionalTypesContext() {
    return (this.flags & 128) > 0;
  }
  set inDisallowConditionalTypesContext(v) {
    v ? this.flags |= 128 : this.flags &= -129;
  }
  get inHackPipelineBody() {
    return (this.flags & 256) > 0;
  }
  set inHackPipelineBody(v) {
    v ? this.flags |= 256 : this.flags &= -257;
  }
  get seenTopicReference() {
    return (this.flags & 512) > 0;
  }
  set seenTopicReference(v) {
    v ? this.flags |= 512 : this.flags &= -513;
  }
  labels = [];
  commentsLen = 0;
  commentStack = [];
  pos = 0;
  type = 138;
  value = null;
  start = 0;
  end = 0;
  lastTokEndLoc = null;
  lastTokStartLoc = null;
  context = [types.brace];
  get canStartJSXElement() {
    return (this.flags & 1024) > 0;
  }
  set canStartJSXElement(v) {
    v ? this.flags |= 1024 : this.flags &= -1025;
  }
  get containsEsc() {
    return (this.flags & 2048) > 0;
  }
  set containsEsc(v) {
    v ? this.flags |= 2048 : this.flags &= -2049;
  }
  firstInvalidTemplateEscapePos = null;
  get hasTopLevelAwait() {
    return (this.flags & 4096) > 0;
  }
  set hasTopLevelAwait(v) {
    v ? this.flags |= 4096 : this.flags &= -4097;
  }
  get tsArrowReturnTypeAllowed() {
    return (this.flags & 8192) > 0;
  }
  set tsArrowReturnTypeAllowed(v) {
    v ? this.flags |= 8192 : this.flags &= -8193;
  }
  get tsGenericArrowParams() {
    return (this.flags & 16384) > 0;
  }
  set tsGenericArrowParams(v) {
    v ? this.flags |= 16384 : this.flags &= -16385;
  }
  strictErrors = /* @__PURE__ */ new Map();
  tokensLength = 0;
  curPosition() {
    return new Position(this.curLine, this.pos - this.lineStart, this.pos + this.startIndex);
  }
  clone() {
    let state = new _State();
    return state.flags = this.flags, state.startIndex = this.startIndex, state.curLine = this.curLine, state.lineStart = this.lineStart, state.startLoc = this.startLoc, state.endLoc = this.endLoc, state.errors = this.errors.slice(), state.noArrowParamsConversionAt = this.noArrowParamsConversionAt.slice(), state.tsArrowReturnTypeRestrictionAt = this.tsArrowReturnTypeRestrictionAt, state.regExpAllowedAt = this.regExpAllowedAt, state.labels = this.labels.slice(), state.commentsLen = this.commentsLen, state.commentStack = this.commentStack.slice(), state.pos = this.pos, state.type = this.type, state.value = this.value, state.start = this.start, state.end = this.end, state.lastTokEndLoc = this.lastTokEndLoc, state.lastTokStartLoc = this.lastTokStartLoc, state.context = this.context.slice(), state.firstInvalidTemplateEscapePos = this.firstInvalidTemplateEscapePos, state.strictErrors = this.strictErrors, state.tokensLength = this.tokensLength, state;
  }
}, _isDigit = function(code2) {
  return code2 >= 48 && code2 <= 57;
}, forbiddenNumericSeparatorSiblings = {
  decBinOct: /* @__PURE__ */ new Set([46, 66, 69, 79, 95, 98, 101, 111, 43, 45]),
  hex: /* @__PURE__ */ new Set([46, 88, 95, 120])
}, isAllowedNumericSeparatorSibling = {
  bin: (ch) => ch === 48 || ch === 49,
  oct: (ch) => ch >= 48 && ch <= 55,
  dec: (ch) => ch >= 48 && ch <= 57,
  hex: (ch) => ch >= 48 && ch <= 57 || ch >= 65 && ch <= 70 || ch >= 97 && ch <= 102
};
function readStringContents(type, input, pos, lineStart, curLine, errors) {
  let initialPos = pos, initialLineStart = lineStart, initialCurLine = curLine, out = "", firstInvalidLoc = null, chunkStart = pos, {
    length
  } = input;
  for (; ; ) {
    if (pos >= length) {
      errors.unterminated(initialPos, initialLineStart, initialCurLine), out += input.slice(chunkStart, pos);
      break;
    }
    let ch = input.charCodeAt(pos);
    if (isStringEnd(type, ch, input, pos)) {
      out += input.slice(chunkStart, pos);
      break;
    }
    if (ch === 92) {
      out += input.slice(chunkStart, pos);
      let res = readEscapedChar(input, pos, lineStart, curLine, type === "template", errors);
      res.ch === null && !firstInvalidLoc ? firstInvalidLoc = {
        pos,
        lineStart,
        curLine
      } : out += res.ch, {
        pos,
        lineStart,
        curLine
      } = res, chunkStart = pos;
    } else ch === 8232 || ch === 8233 ? (++pos, ++curLine, lineStart = pos) : ch === 10 || ch === 13 ? type === "template" ? (out += input.slice(chunkStart, pos) + `
`, ++pos, ch === 13 && input.charCodeAt(pos) === 10 && ++pos, ++curLine, chunkStart = lineStart = pos) : errors.unterminated(initialPos, initialLineStart, initialCurLine) : ++pos;
  }
  return {
    pos,
    str: out,
    firstInvalidLoc,
    lineStart,
    curLine
  };
}
function isStringEnd(type, ch, input, pos) {
  return type === "template" ? ch === 96 || ch === 36 && input.charCodeAt(pos + 1) === 123 : ch === (type === "double" ? 34 : 39);
}
function readEscapedChar(input, pos, lineStart, curLine, inTemplate, errors) {
  let throwOnInvalid = !inTemplate;
  pos++;
  let res = (ch2) => ({
    pos,
    ch: ch2,
    lineStart,
    curLine
  }), ch = input.charCodeAt(pos++);
  switch (ch) {
    case 110:
      return res(`
`);
    case 114:
      return res("\r");
    case 120: {
      let code2;
      return {
        code: code2,
        pos
      } = readHexChar(input, pos, lineStart, curLine, 2, !1, throwOnInvalid, errors), res(code2 === null ? null : String.fromCharCode(code2));
    }
    case 117: {
      let code2;
      return {
        code: code2,
        pos
      } = readCodePoint(input, pos, lineStart, curLine, throwOnInvalid, errors), res(code2 === null ? null : String.fromCodePoint(code2));
    }
    case 116:
      return res("	");
    case 98:
      return res("\b");
    case 118:
      return res("\v");
    case 102:
      return res("\f");
    case 13:
      input.charCodeAt(pos) === 10 && ++pos;
    case 10:
      lineStart = pos, ++curLine;
    case 8232:
    case 8233:
      return res("");
    case 56:
    case 57:
      if (inTemplate)
        return res(null);
      errors.strictNumericEscape(pos - 1, lineStart, curLine);
    default:
      if (ch >= 48 && ch <= 55) {
        let startPos = pos - 1, octalStr = /^[0-7]+/.exec(input.slice(startPos, pos + 2))[0], octal = parseInt(octalStr, 8);
        octal > 255 && (octalStr = octalStr.slice(0, -1), octal = parseInt(octalStr, 8)), pos += octalStr.length - 1;
        let next = input.charCodeAt(pos);
        if (octalStr !== "0" || next === 56 || next === 57) {
          if (inTemplate)
            return res(null);
          errors.strictNumericEscape(startPos, lineStart, curLine);
        }
        return res(String.fromCharCode(octal));
      }
      return res(String.fromCharCode(ch));
  }
}
function readHexChar(input, pos, lineStart, curLine, len, forceLen, throwOnInvalid, errors) {
  let initialPos = pos, n;
  return {
    n,
    pos
  } = readInt(input, pos, lineStart, curLine, 16, len, forceLen, !1, errors, !throwOnInvalid), n === null && (throwOnInvalid ? errors.invalidEscapeSequence(initialPos, lineStart, curLine) : pos = initialPos - 1), {
    code: n,
    pos
  };
}
function readInt(input, pos, lineStart, curLine, radix, len, forceLen, allowNumSeparator, errors, bailOnError) {
  let start = pos, forbiddenSiblings = radix === 16 ? forbiddenNumericSeparatorSiblings.hex : forbiddenNumericSeparatorSiblings.decBinOct, isAllowedSibling = radix === 16 ? isAllowedNumericSeparatorSibling.hex : radix === 10 ? isAllowedNumericSeparatorSibling.dec : radix === 8 ? isAllowedNumericSeparatorSibling.oct : isAllowedNumericSeparatorSibling.bin, invalid = !1, total = 0;
  for (let i = 0, e = len ?? 1 / 0; i < e; ++i) {
    let code2 = input.charCodeAt(pos), val;
    if (code2 === 95 && allowNumSeparator !== "bail") {
      let prev = input.charCodeAt(pos - 1), next = input.charCodeAt(pos + 1);
      if (allowNumSeparator) {
        if (Number.isNaN(next) || !isAllowedSibling(next) || forbiddenSiblings.has(prev)) {
          if (bailOnError) return {
            n: null,
            pos
          };
          errors.unexpectedNumericSeparator(pos, lineStart, curLine);
        }
      } else {
        if (bailOnError) return {
          n: null,
          pos
        };
        errors.numericSeparatorInEscapeSequence(pos, lineStart, curLine);
      }
      ++pos;
      continue;
    }
    if (code2 >= 97 ? val = code2 - 97 + 10 : code2 >= 65 ? val = code2 - 65 + 10 : _isDigit(code2) ? val = code2 - 48 : val = 1 / 0, val >= radix)
      if (val <= 9) {
        if (bailOnError) return {
          n: null,
          pos
        };
        errors.invalidDigit(pos, lineStart, curLine, radix), val = 0;
      } else if (forceLen)
        val = 0, invalid = !0;
      else
        break;
    ++pos, total = total * radix + val;
  }
  return pos === start || len != null && pos - start !== len || invalid ? {
    n: null,
    pos
  } : {
    n: total,
    pos
  };
}
function readCodePoint(input, pos, lineStart, curLine, throwOnInvalid, errors) {
  let ch = input.charCodeAt(pos), code2;
  if (ch === 123) {
    ++pos;
    let rightCurlyBracePos = input.indexOf("}", pos);
    if (rightCurlyBracePos === -1)
      return throwOnInvalid && errors.invalidEscapeSequence(pos, lineStart, curLine), {
        code: null,
        pos
      };
    if ({
      code: code2,
      pos
    } = readHexChar(input, pos, lineStart, curLine, rightCurlyBracePos - pos, !0, throwOnInvalid, errors), ++pos, code2 !== null && code2 > 1114111)
      return throwOnInvalid && errors.invalidCodePoint(pos, lineStart, curLine), {
        code: null,
        pos
      };
  } else
    ({
      code: code2,
      pos
    } = readHexChar(input, pos, lineStart, curLine, 4, !1, throwOnInvalid, errors));
  return {
    code: code2,
    pos
  };
}
function buildPosition(pos, lineStart, curLine) {
  return new Position(curLine, pos - lineStart, pos);
}
var VALID_REGEX_FLAGS = /* @__PURE__ */ new Set([103, 109, 115, 105, 121, 117, 100, 118]), Token = class {
  constructor(state) {
    let startIndex = state.startIndex || 0;
    this.type = state.type, this.value = state.value, this.start = startIndex + state.start, this.end = startIndex + state.end, this.loc = new SourceLocation(state.startLoc, state.endLoc);
  }
}, locDataCache, asciiIdentifierChar = new Uint8Array(128);
for (let i = 0; i < 128; i++)
  asciiIdentifierChar[i] = isIdentifierChar(i) ? 1 : 0;
var keywordBuckets = [], maxKeywordLength = 0;
keywords$1.forEach((type, word) => {
  let index = word.length << 7 | word.charCodeAt(0);
  (keywordBuckets[index] ??= []).push(word, type), word.length > maxKeywordLength && (maxKeywordLength = word.length);
});
function lookupKeyword(word, firstCode) {
  let {
    length
  } = word;
  if (length > maxKeywordLength || firstCode >= 128) return;
  let bucket = keywordBuckets[length << 7 | firstCode];
  if (bucket !== void 0) {
    for (let i = 0; i < bucket.length; i += 2)
      if (bucket[i] === word) return bucket[i + 1];
  }
}
var Tokenizer = class extends CommentsParser {
  isLookahead;
  tokens = [];
  constructor(options, input) {
    super(), this.state = new State(), this.state.init(options), this.input = input, this.length = input.length, this.comments = [], this.isLookahead = !1, (!locDataCache || locDataCache.length < (this.length + 1) * 2) && (locDataCache = new Uint32Array((this.length + 1) * 2)), this.locData = locDataCache;
  }
  setLoc(loc) {
    let dataIndex = this.offsetToSourcePos(loc.index);
    this.locData[dataIndex * 2] = loc.line, this.locData[dataIndex * 2 + 1] = loc.column;
  }
  getLoc(locIndex) {
    let dataIndex = this.offsetToSourcePos(locIndex);
    return new Position(this.locData[dataIndex * 2], this.locData[dataIndex * 2 + 1], locIndex);
  }
  pushToken(token) {
    this.tokens.length = this.state.tokensLength, this.tokens.push(token), ++this.state.tokensLength;
  }
  next() {
    this.checkKeywordEscapes(), this.optionFlags & 512 && this.pushToken(new Token(this.state)), this.state.lastTokEndLoc = this.state.endLoc, this.state.lastTokStartLoc = this.state.startLoc, this.nextToken();
  }
  eat(type) {
    return this.match(type) ? (this.next(), !0) : !1;
  }
  match(type) {
    return this.state.type === type;
  }
  createLookaheadState(state) {
    let next = new State();
    return next.flags = 0, next.inType = state.inType, next.strict = state.strict, next.pos = state.pos, next.type = state.type, next.start = state.start, next.end = state.end, next.context[0] = this.curContext(), next.startLoc = state.startLoc, next.lastTokEndLoc = state.lastTokEndLoc, next.curLine = state.curLine, next.lineStart = state.lineStart, next.startIndex = state.startIndex, next;
  }
  lookahead() {
    let old = this.state;
    this.state = this.createLookaheadState(old), this.isLookahead = !0, this.nextToken(), this.isLookahead = !1;
    let curr = this.state;
    return this.state = old, curr;
  }
  nextTokenStart() {
    return this.nextTokenStartSince(this.state.pos);
  }
  nextTokenStartSince(pos) {
    let skipWhiteSpaceRe = this.inModule || !(this.optionFlags & 16384) ? skipWhiteSpace : skipWhiteSpaceAnnexB;
    return skipWhiteSpaceRe.lastIndex = pos, skipWhiteSpaceRe.test(this.input) ? skipWhiteSpaceRe.lastIndex : pos;
  }
  lookaheadCharCode() {
    return this.lookaheadCharCodeSince(this.state.pos);
  }
  lookaheadCharCodeSince(pos) {
    return this.input.charCodeAt(this.nextTokenStartSince(pos));
  }
  nextTokenInLineStart() {
    return this.nextTokenInLineStartSince(this.state.pos);
  }
  nextTokenInLineStartSince(pos) {
    return skipWhiteSpaceInLine.lastIndex = pos, skipWhiteSpaceInLine.test(this.input) ? skipWhiteSpaceInLine.lastIndex : pos;
  }
  lookaheadInLineCharCode() {
    return this.input.charCodeAt(this.nextTokenInLineStart());
  }
  codePointAtPos(pos) {
    let cp = this.input.charCodeAt(pos);
    if ((cp & 64512) === 55296 && ++pos < this.input.length) {
      let trail = this.input.charCodeAt(pos);
      (trail & 64512) === 56320 && (cp = 65536 + ((cp & 1023) << 10) + (trail & 1023));
    }
    return cp;
  }
  setStrict(strict) {
    this.state.strict = strict, strict && (this.state.strictErrors.forEach(([toParseError, at]) => this.raise(toParseError, at)), this.state.strictErrors.clear());
  }
  curContext() {
    return this.state.context[this.state.context.length - 1];
  }
  nextToken() {
    if (this.skipSpace(), this.state.start = this.state.pos, this.isLookahead || (this.state.startLoc = this.state.curPosition()), this.state.pos >= this.length) {
      this.finishToken(138);
      return;
    }
    this.getTokenFromCode(this.codePointAtPos(this.state.pos));
  }
  skipBlockComment(commentEnd) {
    let startLoc;
    this.isLookahead || (startLoc = this.state.curPosition());
    let start = this.state.pos, end = this.input.indexOf(commentEnd, start + 2);
    if (end === -1)
      throw this.raise(Errors.UnterminatedComment, this.state.curPosition());
    this.state.pos = end + commentEnd.length;
    let value = this.input.slice(start + 2, end);
    for (lineBreakG.lastIndex = 0; lineBreakG.test(value); )
      ++this.state.curLine, this.state.lineStart = start + 2 + lineBreakG.lastIndex;
    if (this.isLookahead) return;
    let comment = {
      type: "CommentBlock",
      value,
      start: this.sourceToOffsetPos(start),
      end: this.sourceToOffsetPos(end + commentEnd.length),
      loc: new SourceLocation(startLoc, this.state.curPosition())
    };
    return this.optionFlags & 512 && this.pushToken(comment), comment;
  }
  skipLineComment(startSkip) {
    let start = this.state.pos, startLoc;
    this.isLookahead || (startLoc = this.state.curPosition());
    let ch = this.input.charCodeAt(this.state.pos += startSkip);
    if (this.state.pos < this.length)
      for (; !isNewLine(ch) && ++this.state.pos < this.length; )
        ch = this.input.charCodeAt(this.state.pos);
    if (this.isLookahead) return;
    let end = this.state.pos, comment = {
      type: "CommentLine",
      value: this.input.slice(start + startSkip, end),
      start: this.sourceToOffsetPos(start),
      end: this.sourceToOffsetPos(end),
      loc: new SourceLocation(startLoc, this.state.curPosition())
    };
    return this.optionFlags & 512 && this.pushToken(comment), comment;
  }
  skipSpace() {
    let spaceStart = this.state.pos, attachComment = (this.optionFlags & 8192) > 0, comments, {
      input,
      length
    } = this, pos = spaceStart;
    loop: for (; pos < length; ) {
      let ch = input.charCodeAt(pos);
      switch (ch) {
        case 32:
        case 160:
        case 9:
          ++pos;
          break;
        case 13:
          input.charCodeAt(pos + 1) === 10 && ++pos;
        case 10:
        case 8232:
        case 8233:
          ++pos, ++this.state.curLine, this.state.lineStart = pos;
          break;
        case 47:
          switch (input.charCodeAt(pos + 1)) {
            case 42: {
              this.state.pos = pos;
              let comment = this.skipBlockComment("*/");
              pos = this.state.pos, comment !== void 0 && (this.addComment(comment), attachComment && (comments ??= []).push(comment));
              break;
            }
            case 47: {
              this.state.pos = pos;
              let comment = this.skipLineComment(2);
              pos = this.state.pos, comment !== void 0 && (this.addComment(comment), attachComment && (comments ??= []).push(comment));
              break;
            }
            default:
              break loop;
          }
          break;
        default:
          if (isWhitespace(ch))
            ++pos;
          else if (ch === 45 && !this.inModule && this.optionFlags & 16384)
            if (input.charCodeAt(pos + 1) === 45 && input.charCodeAt(pos + 2) === 62 && (spaceStart === 0 || this.state.lineStart > spaceStart)) {
              this.state.pos = pos;
              let comment = this.skipLineComment(3);
              pos = this.state.pos, comment !== void 0 && (this.addComment(comment), attachComment && (comments ??= []).push(comment));
            } else
              break loop;
          else if (ch === 60 && !this.inModule && this.optionFlags & 16384)
            if (input.charCodeAt(pos + 1) === 33 && input.charCodeAt(pos + 2) === 45 && input.charCodeAt(pos + 3) === 45) {
              this.state.pos = pos;
              let comment = this.skipLineComment(4);
              pos = this.state.pos, comment !== void 0 && (this.addComment(comment), attachComment && (comments ??= []).push(comment));
            } else
              break loop;
          else
            break loop;
      }
    }
    if (this.state.pos = pos, comments?.length) {
      let end = this.state.pos, commentWhitespace = {
        start: this.sourceToOffsetPos(spaceStart),
        end: this.sourceToOffsetPos(end),
        comments,
        leadingNode: null,
        trailingNode: null,
        containingNode: null
      };
      this.state.commentStack.push(commentWhitespace);
    }
  }
  finishToken(type, val) {
    this.state.end = this.state.pos, this.state.endLoc = this.state.curPosition();
    let prevType = this.state.type;
    this.state.type = type, this.state.value = val, this.isLookahead || this.updateContext(prevType);
  }
  replaceToken(type) {
    this.state.type = type, this.updateContext();
  }
  readToken_numberSign() {
    if (this.state.pos === 0 && this.readToken_interpreter())
      return;
    let nextPos = this.state.pos + 1, next = this.codePointAtPos(nextPos);
    if (next >= 48 && next <= 57)
      throw this.raise(Errors.UnexpectedDigitAfterHash, this.state.curPosition());
    isIdentifierStart(next) ? (++this.state.pos, this.finishToken(137, this.readWord1(next))) : next === 92 ? (++this.state.pos, this.finishToken(137, this.readWord1())) : this.finishOp(23, 1);
  }
  readToken_dot() {
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (next >= 48 && next <= 57) {
      this.readNumber(!0);
      return;
    }
    next === 46 && this.input.charCodeAt(this.state.pos + 2) === 46 ? (this.state.pos += 3, this.finishToken(17)) : (++this.state.pos, this.finishToken(12));
  }
  readToken_slash() {
    this.input.charCodeAt(this.state.pos + 1) === 61 ? this.finishOp(27, 2) : this.finishOp(52, 1);
  }
  readToken_interpreter() {
    if (this.state.pos !== 0 || this.length < 2) return !1;
    let ch = this.input.charCodeAt(this.state.pos + 1);
    if (ch !== 33) return !1;
    let start = this.state.pos;
    for (this.state.pos += 1; !isNewLine(ch) && ++this.state.pos < this.length; )
      ch = this.input.charCodeAt(this.state.pos);
    let value = this.input.slice(start + 2, this.state.pos);
    return this.finishToken(24, value), !0;
  }
  readToken_mult_modulo(code2) {
    let type = code2 === 42 ? 51 : 50, width = 1, next = this.input.charCodeAt(this.state.pos + 1);
    code2 === 42 && next === 42 && (width++, next = this.input.charCodeAt(this.state.pos + 2), type = 53), next === 61 && !this.state.inType && (width++, type = code2 === 37 ? 29 : 26), this.finishOp(type, width);
  }
  readToken_pipe_amp(code2) {
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (next === code2) {
      this.input.charCodeAt(this.state.pos + 2) === 61 ? this.finishOp(26, 3) : this.finishOp(code2 === 124 ? 37 : 38, 2);
      return;
    }
    if (code2 === 124 && next === 62) {
      this.finishOp(35, 2);
      return;
    }
    if (next === 61) {
      this.finishOp(26, 2);
      return;
    }
    this.finishOp(code2 === 124 ? 39 : 41, 1);
  }
  readToken_caret() {
    let next = this.input.charCodeAt(this.state.pos + 1);
    next === 61 && !this.state.inType ? this.finishOp(28, 2) : next === 94 && this.hasPlugin(["pipelineOperator", {
      proposal: "hack",
      topicToken: "^^"
    }]) ? (this.finishOp(33, 2), this.input.codePointAt(this.state.pos) === 94 && this.unexpected()) : this.finishOp(40, 1);
  }
  readToken_atSign() {
    this.input.charCodeAt(this.state.pos + 1) === 64 && this.hasPlugin(["pipelineOperator", {
      proposal: "hack",
      topicToken: "@@"
    }]) ? this.finishOp(34, 2) : this.finishOp(22, 1);
  }
  readToken_plus_min(code2) {
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (next === code2) {
      this.finishOp(30, 2);
      return;
    }
    next === 61 ? this.finishOp(26, 2) : this.finishOp(49, 1);
  }
  readToken_lt() {
    let {
      pos
    } = this.state, next = this.input.charCodeAt(pos + 1);
    if (next === 60) {
      if (this.input.charCodeAt(pos + 2) === 61) {
        this.finishOp(26, 3);
        return;
      }
      this.finishOp(47, 2);
      return;
    }
    if (next === 61) {
      this.finishOp(45, 2);
      return;
    }
    this.finishOp(43, 1);
  }
  readToken_gt() {
    let {
      pos
    } = this.state, next = this.input.charCodeAt(pos + 1);
    if (next === 62) {
      let size = this.input.charCodeAt(pos + 2) === 62 ? 3 : 2;
      if (this.input.charCodeAt(pos + size) === 61) {
        this.finishOp(26, size + 1);
        return;
      }
      this.finishOp(48, size);
      return;
    }
    if (next === 61) {
      this.finishOp(45, 2);
      return;
    }
    this.finishOp(44, 1);
  }
  readToken_eq_excl(code2) {
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (next === 61) {
      this.finishOp(42, this.input.charCodeAt(this.state.pos + 2) === 61 ? 3 : 2);
      return;
    }
    if (code2 === 61 && next === 62) {
      this.state.pos += 2, this.finishToken(15);
      return;
    }
    this.finishOp(code2 === 61 ? 25 : 31, 1);
  }
  readToken_question() {
    let next = this.input.charCodeAt(this.state.pos + 1), next2 = this.input.charCodeAt(this.state.pos + 2);
    next === 63 ? next2 === 61 ? this.finishOp(26, 3) : this.finishOp(36, 2) : next === 46 && !(next2 >= 48 && next2 <= 57) ? (this.state.pos += 2, this.finishToken(14)) : (++this.state.pos, this.finishToken(13));
  }
  getTokenFromCode(code2) {
    switch (code2) {
      case 46:
        this.readToken_dot();
        return;
      case 40:
        ++this.state.pos, this.finishToken(6);
        return;
      case 41:
        ++this.state.pos, this.finishToken(7);
        return;
      case 59:
        ++this.state.pos, this.finishToken(9);
        return;
      case 44:
        ++this.state.pos, this.finishToken(8);
        return;
      case 91:
        ++this.state.pos, this.finishToken(0);
        return;
      case 93:
        ++this.state.pos, this.finishToken(1);
        return;
      case 123:
        ++this.state.pos, this.finishToken(2);
        return;
      case 125:
        ++this.state.pos, this.finishToken(4);
        return;
      case 58:
        this.hasPlugin("functionBind") && this.input.charCodeAt(this.state.pos + 1) === 58 ? this.finishOp(11, 2) : (++this.state.pos, this.finishToken(10));
        return;
      case 63:
        this.readToken_question();
        return;
      case 96:
        this.readTemplateToken();
        return;
      case 48: {
        let next = this.input.charCodeAt(this.state.pos + 1);
        if (next === 120 || next === 88) {
          this.readRadixNumber(16);
          return;
        }
        if (next === 111 || next === 79) {
          this.readRadixNumber(8);
          return;
        }
        if (next === 98 || next === 66) {
          this.readRadixNumber(2);
          return;
        }
      }
      case 49:
      case 50:
      case 51:
      case 52:
      case 53:
      case 54:
      case 55:
      case 56:
      case 57:
        this.readNumber(!1);
        return;
      case 34:
      case 39:
        this.readString(code2);
        return;
      case 47:
        this.readToken_slash();
        return;
      case 37:
      case 42:
        this.readToken_mult_modulo(code2);
        return;
      case 124:
      case 38:
        this.readToken_pipe_amp(code2);
        return;
      case 94:
        this.readToken_caret();
        return;
      case 43:
      case 45:
        this.readToken_plus_min(code2);
        return;
      case 60:
        this.readToken_lt();
        return;
      case 62:
        this.readToken_gt();
        return;
      case 61:
      case 33:
        this.readToken_eq_excl(code2);
        return;
      case 126:
        this.finishOp(32, 1);
        return;
      case 64:
        this.readToken_atSign();
        return;
      case 35:
        this.readToken_numberSign();
        return;
      case 92:
        this.readWord();
        return;
      default:
        if (isIdentifierStart(code2)) {
          this.readWord(code2);
          return;
        }
    }
    throw this.raise(Errors.InvalidOrUnexpectedToken, this.state.curPosition(), {
      unexpected: String.fromCodePoint(code2)
    });
  }
  finishOp(type, size) {
    let str2 = this.input.slice(this.state.pos, this.state.pos + size);
    this.state.pos += size, this.finishToken(type, str2);
  }
  readRegexp() {
    let startLoc = this.state.startLoc, start = this.state.start + 1, escaped, inClass, {
      pos
    } = this.state;
    for (; ; ++pos) {
      if (pos >= this.length)
        throw this.raise(Errors.UnterminatedRegExp, createPositionWithColumnOffset(startLoc, 1));
      let ch = this.input.charCodeAt(pos);
      if (isNewLine(ch))
        throw this.raise(Errors.UnterminatedRegExp, createPositionWithColumnOffset(startLoc, 1));
      if (escaped)
        escaped = !1;
      else {
        if (ch === 91)
          inClass = !0;
        else if (ch === 93 && inClass)
          inClass = !1;
        else if (ch === 47 && !inClass)
          break;
        escaped = ch === 92;
      }
    }
    let content = this.input.slice(start, pos);
    ++pos;
    let mods = "", nextPos = () => createPositionWithColumnOffset(startLoc, pos + 2 - start);
    for (; pos < this.length; ) {
      let cp = this.codePointAtPos(pos), char = String.fromCharCode(cp);
      if (VALID_REGEX_FLAGS.has(cp))
        cp === 118 ? mods.includes("u") && this.raise(Errors.IncompatibleRegExpUVFlags, nextPos()) : cp === 117 && mods.includes("v") && this.raise(Errors.IncompatibleRegExpUVFlags, nextPos()), mods.includes(char) && this.raise(Errors.DuplicateRegExpFlags, nextPos());
      else if (isIdentifierChar(cp) || cp === 92)
        this.raise(Errors.MalformedRegExpFlags, nextPos());
      else
        break;
      ++pos, mods += char;
    }
    this.state.pos = pos, this.finishToken(136, {
      pattern: content,
      flags: mods
    });
  }
  readInt(radix, len, forceLen = !1, allowNumSeparator = !0) {
    let {
      n,
      pos
    } = readInt(this.input, this.state.pos, this.state.lineStart, this.state.curLine, radix, len, forceLen, allowNumSeparator, this.errorHandlers_readInt, !1);
    return this.state.pos = pos, n;
  }
  readLiteralInt(radix) {
    let pos = this.state.pos, val = 0, code2;
    for (; ; ) {
      code2 = this.input.charCodeAt(pos);
      let digit;
      if (code2 >= 48 && code2 <= 57)
        digit = code2 - 48;
      else {
        if (digit = (code2 | 32) - 97, digit < 0 || digit > 5) break;
        digit += 10;
      }
      if (digit >= radix) break;
      val = val * radix + digit, ++pos;
    }
    return code2 === 95 || code2 >= 48 && code2 <= 57 ? this.readInt(radix) : pos === this.state.pos ? null : (this.state.pos = pos, val);
  }
  readRadixNumber(radix) {
    let start = this.state.pos, startLoc = this.state.curPosition();
    this.state.pos += 2;
    let val = this.readLiteralInt(radix), end = this.state.pos;
    val == null && this.raise(Errors.InvalidDigit, createPositionWithColumnOffset(startLoc, 2), {
      radix
    });
    let isBigInt = this.input.charCodeAt(this.state.pos) === 110;
    if (isBigInt && ++this.state.pos, isIdentifierStart(this.codePointAtPos(this.state.pos)))
      throw this.raise(Errors.NumberIdentifier, this.state.curPosition());
    if (isBigInt || val !== null && val > Number.MAX_SAFE_INTEGER) {
      let str2 = this.input.slice(start, end).replaceAll("_", "");
      if (isBigInt) {
        this.finishToken(135, str2);
        return;
      }
      val = Number(radix !== 16 && this.optionFlags & 4096 ? str2.replace(radix === 2 ? /[2-9]/g : /[89]/g, "0") : str2);
    }
    this.finishToken(134, val);
  }
  readNumber(startsWithDot) {
    let start = this.state.pos, startLoc = this.state.curPosition(), isFloat = !1, isOctal = !1, integerValue = startsWithDot ? 0 : this.readLiteralInt(10), hasLeadingZero = this.state.pos - start >= 2 && this.input.charCodeAt(start) === 48;
    if (hasLeadingZero) {
      let integer = this.input.slice(start, this.state.pos);
      if (this.recordStrictModeErrors(Errors.StrictOctalLiteral, startLoc), !this.state.strict) {
        let underscorePos = integer.indexOf("_");
        underscorePos > 0 && this.raise(Errors.ZeroDigitNumericSeparator, createPositionWithColumnOffset(startLoc, underscorePos));
      }
      isOctal = !/[89]/.test(integer);
    }
    let next = this.input.charCodeAt(this.state.pos);
    next === 46 && !isOctal && (++this.state.pos, this.readLiteralInt(10), isFloat = !0, next = this.input.charCodeAt(this.state.pos)), (next === 69 || next === 101) && !isOctal && (next = this.input.charCodeAt(++this.state.pos), (next === 43 || next === 45) && ++this.state.pos, this.readLiteralInt(10) === null && this.raise(Errors.InvalidOrMissingExponent, startLoc), isFloat = !0, next = this.input.charCodeAt(this.state.pos));
    let end = this.state.pos, isBigInt = next === 110;
    if (isBigInt && ((isFloat || hasLeadingZero) && this.raise(Errors.InvalidBigIntLiteral, startLoc), ++this.state.pos), isIdentifierStart(this.codePointAtPos(this.state.pos)))
      throw this.raise(Errors.NumberIdentifier, this.state.curPosition());
    if (!isFloat && !isBigInt && !hasLeadingZero && integerValue <= Number.MAX_SAFE_INTEGER) {
      this.finishToken(134, integerValue);
      return;
    }
    let str2 = this.input.slice(start, end).replaceAll("_", "");
    if (isBigInt) {
      this.finishToken(135, str2);
      return;
    }
    let val = isOctal ? parseInt(str2, 8) : parseFloat(str2);
    this.finishToken(134, val);
  }
  readCodePoint(throwOnInvalid) {
    let {
      code: code2,
      pos
    } = readCodePoint(this.input, this.state.pos, this.state.lineStart, this.state.curLine, throwOnInvalid, this.errorHandlers_readCodePoint);
    return this.state.pos = pos, code2;
  }
  readString(quote) {
    let {
      str: str2,
      pos,
      curLine,
      lineStart
    } = readStringContents(quote === 34 ? "double" : "single", this.input, this.state.pos + 1, this.state.lineStart, this.state.curLine, this.errorHandlers_readStringContents_string);
    this.state.pos = pos + 1, this.state.lineStart = lineStart, this.state.curLine = curLine, this.finishToken(133, str2);
  }
  readTemplateContinuation() {
    this.match(4) || this.unexpected(null, 4), this.state.pos--, this.readTemplateToken();
  }
  readTemplateToken() {
    let opening = this.input[this.state.pos], {
      str: str2,
      firstInvalidLoc,
      pos,
      curLine,
      lineStart
    } = readStringContents("template", this.input, this.state.pos + 1, this.state.lineStart, this.state.curLine, this.errorHandlers_readStringContents_template);
    this.state.pos = pos + 1, this.state.lineStart = lineStart, this.state.curLine = curLine, firstInvalidLoc && (this.state.firstInvalidTemplateEscapePos = new Position(firstInvalidLoc.curLine, firstInvalidLoc.pos - firstInvalidLoc.lineStart, this.sourceToOffsetPos(firstInvalidLoc.pos))), this.input.codePointAt(pos) === 96 ? this.finishToken(20, firstInvalidLoc ? null : opening + str2 + "`") : (this.state.pos++, this.finishToken(21, firstInvalidLoc ? null : opening + str2 + "${"));
  }
  recordStrictModeErrors(toParseError, at) {
    if (this.isLookahead) return;
    let index = at.index;
    this.state.strict && !this.state.strictErrors.has(index) ? this.raise(toParseError, at) : this.state.strictErrors.set(index, [toParseError, at]);
  }
  readWord1(firstCode) {
    this.state.containsEsc = !1;
    let word = "", start = this.state.pos, chunkStart = start, {
      input,
      length
    } = this, pos = start;
    for (firstCode !== void 0 && (pos += firstCode <= 65535 ? 1 : 2); pos < length; ) {
      let ch = input.charCodeAt(pos);
      if (ch < 128) {
        if (asciiIdentifierChar[ch] === 1) {
          ++pos;
          continue;
        }
        if (ch !== 92) break;
        this.state.containsEsc = !0, word += input.slice(chunkStart, pos), this.state.pos = pos;
        let escStart = this.state.curPosition(), identifierCheck = pos === start ? isIdentifierStart : isIdentifierChar;
        if (input.charCodeAt(++this.state.pos) !== 117) {
          this.raise(Errors.MissingUnicodeEscape, this.state.curPosition()), chunkStart = this.state.pos - 1, pos = this.state.pos;
          continue;
        }
        ++this.state.pos;
        let esc = this.readCodePoint(!0);
        esc !== null && (identifierCheck(esc) || this.raise(Errors.EscapedCharNotAnIdentifier, escStart), word += String.fromCodePoint(esc)), chunkStart = pos = this.state.pos;
      } else {
        if ((ch & 64512) === 55296 && pos + 1 < length) {
          let trail = input.charCodeAt(pos + 1);
          (trail & 64512) === 56320 && (ch = 65536 + ((ch & 1023) << 10) + (trail & 1023));
        }
        if (isIdentifierChar(ch))
          pos += ch <= 65535 ? 1 : 2;
        else
          break;
      }
    }
    return this.state.pos = pos, word + input.slice(chunkStart, pos);
  }
  readWord(firstCode) {
    let word = this.readWord1(firstCode), type = lookupKeyword(word, firstCode === void 0 ? word.charCodeAt(0) : firstCode);
    type !== void 0 ? this.finishToken(type, tokenLabelName(type)) : this.finishToken(131, word);
  }
  checkKeywordEscapes() {
    let {
      type
    } = this.state;
    tokenIsKeyword(type) && this.state.containsEsc && this.raise(Errors.InvalidEscapedReservedWord, this.state.startLoc, {
      reservedWord: tokenLabelName(type)
    });
  }
  raise(toParseError, at, details = {}) {
    let loc = at instanceof Position ? at : typeof at == "number" ? this.getLoc(at) : this.optionFlags & 256 ? at.loc.start : this.getLoc(at.start), pos = at instanceof Position ? loc.index : typeof at == "number" ? at : at.start, error = toParseError(loc, pos, details);
    if (!(this.optionFlags & 4096)) throw error;
    return this.isLookahead || this.state.errors.push(error), error;
  }
  raiseOverwrite(toParseError, at, details = {}) {
    let loc = at instanceof Position ? at : this.optionFlags & 256 ? at.loc.start : this.getLoc(at.start), pos = at instanceof Position ? loc.index : at.start, errors = this.state.errors;
    for (let i = errors.length - 1; i >= 0; i--) {
      let error = errors[i];
      if (error.pos === pos)
        return errors[i] = toParseError(loc, pos, details);
      if (error.pos < pos) break;
    }
    return this.raise(toParseError, loc, details);
  }
  updateContext(prevType) {
  }
  unexpected(loc, type) {
    throw this.raise(Errors.UnexpectedToken, loc ?? this.state.startLoc, {
      expected: type ? tokenLabelName(type) : null
    });
  }
  expectPlugin(pluginName, loc) {
    if (this.hasPlugin(pluginName))
      return !0;
    throw this.raise(Errors.MissingPlugin, loc ?? this.state.startLoc, {
      missingPlugin: [pluginName]
    });
  }
  expectOnePlugin(pluginNames) {
    if (!pluginNames.some((name2) => this.hasPlugin(name2)))
      throw this.raise(Errors.MissingOneOfPlugins, this.state.startLoc, {
        missingPlugin: pluginNames
      });
  }
  errorBuilder(error) {
    return (pos, lineStart, curLine) => {
      this.raise(error, buildPosition(pos, lineStart, curLine));
    };
  }
  errorHandlers_readInt = {
    invalidDigit: (pos, lineStart, curLine, radix) => {
      this.raise(Errors.InvalidDigit, buildPosition(pos, lineStart, curLine), {
        radix
      });
    },
    numericSeparatorInEscapeSequence: this.errorBuilder(Errors.NumericSeparatorInEscapeSequence),
    unexpectedNumericSeparator: this.errorBuilder(Errors.UnexpectedNumericSeparator)
  };
  errorHandlers_readCodePoint = {
    ...this.errorHandlers_readInt,
    invalidEscapeSequence: this.errorBuilder(Errors.InvalidEscapeSequence),
    invalidCodePoint: this.errorBuilder(Errors.InvalidCodePoint)
  };
  errorHandlers_readStringContents_string = {
    ...this.errorHandlers_readCodePoint,
    strictNumericEscape: (pos, lineStart, curLine) => {
      this.recordStrictModeErrors(Errors.StrictNumericEscape, buildPosition(pos, lineStart, curLine));
    },
    unterminated: (pos, lineStart, curLine) => {
      throw this.raise(Errors.UnterminatedString, buildPosition(pos - 1, lineStart, curLine));
    }
  };
  errorHandlers_readStringContents_template = {
    ...this.errorHandlers_readCodePoint,
    strictNumericEscape: this.errorBuilder(Errors.StrictNumericEscape),
    unterminated: (pos, lineStart, curLine) => {
      throw this.raise(Errors.UnterminatedTemplate, buildPosition(pos, lineStart, curLine));
    }
  };
}, ClassScope = class {
  privateNames = /* @__PURE__ */ new Set();
  loneAccessors = /* @__PURE__ */ new Map();
  undefinedPrivateNames = /* @__PURE__ */ new Map();
}, ClassScopeHandler = class {
  parser;
  stack = [];
  constructor(parser) {
    this.parser = parser;
  }
  current() {
    return this.stack[this.stack.length - 1];
  }
  enter() {
    this.stack.push(new ClassScope());
  }
  exit() {
    let oldClassScope = this.stack.pop(), current = this.current();
    for (let [name2, loc] of Array.from(oldClassScope.undefinedPrivateNames))
      current ? current.undefinedPrivateNames.has(name2) || current.undefinedPrivateNames.set(name2, loc) : this.parser.raise(Errors.InvalidPrivateFieldResolution, loc, {
        identifierName: name2
      });
  }
  declarePrivateName(name2, elementType, loc) {
    let {
      privateNames,
      loneAccessors,
      undefinedPrivateNames
    } = this.current(), redefined = privateNames.has(name2);
    if (elementType & 3) {
      let accessor = redefined && loneAccessors.get(name2);
      if (accessor) {
        let oldStatic = accessor & 4, newStatic = elementType & 4, oldKind = accessor & 3, newKind = elementType & 3;
        redefined = oldKind === newKind || oldStatic !== newStatic, redefined || loneAccessors.delete(name2);
      } else redefined || loneAccessors.set(name2, elementType);
    }
    redefined && this.parser.raise(Errors.PrivateNameRedeclaration, loc, {
      identifierName: name2
    }), privateNames.add(name2), undefinedPrivateNames.delete(name2);
  }
  usePrivateName(name2, loc) {
    let classScope;
    for (classScope of this.stack)
      if (classScope.privateNames.has(name2)) return;
    classScope ? classScope.undefinedPrivateNames.set(name2, loc) : this.parser.raise(Errors.InvalidPrivateFieldResolution, loc, {
      identifierName: name2
    });
  }
}, ExpressionScope = class {
  constructor(type = 0) {
    this.type = type;
  }
  canBeArrowParameterDeclaration() {
    return this.type === 2 || this.type === 1;
  }
  isCertainlyParameterDeclaration() {
    return this.type === 3;
  }
  isInitializer() {
    return this.type === 4;
  }
}, ArrowHeadParsingScope = class extends ExpressionScope {
  declarationErrors = /* @__PURE__ */ new Map();
  constructor(type) {
    super(type);
  }
  recordDeclarationError(ParsingErrorClass, index) {
    this.declarationErrors.set(index, ParsingErrorClass);
  }
  clearDeclarationError(index) {
    this.declarationErrors.delete(index);
  }
  iterateErrors(iterator) {
    this.declarationErrors.forEach(iterator);
  }
}, ExpressionScopeHandler = class {
  parser;
  stack = [new ExpressionScope()];
  constructor(parser) {
    this.parser = parser;
  }
  enter(scope) {
    this.stack.push(scope);
  }
  exit() {
    this.stack.pop();
  }
  canBeInParameters() {
    let scope = this.stack[this.stack.length - 1];
    return scope.canBeArrowParameterDeclaration() || scope.isCertainlyParameterDeclaration();
  }
  recordParameterInitializerError(toParseError, loc) {
    let {
      stack
    } = this, i = stack.length - 1, scope = stack[i];
    for (; !scope.isCertainlyParameterDeclaration(); ) {
      if (scope.canBeArrowParameterDeclaration())
        scope.recordDeclarationError(toParseError, loc);
      else if (!scope.isInitializer())
        return;
      scope = stack[--i];
    }
    this.parser.raise(toParseError, loc);
  }
  recordArrowParameterBindingError(error, node) {
    let {
      stack
    } = this, scope = stack[stack.length - 1], origin = node.start;
    if (scope.isCertainlyParameterDeclaration())
      this.parser.raise(error, origin);
    else if (scope.canBeArrowParameterDeclaration())
      scope.recordDeclarationError(error, origin);
    else
      return;
  }
  recordAsyncArrowParametersError(at) {
    let {
      stack
    } = this;
    for (let i = stack.length - 1; ; i--) {
      let scope = stack[i];
      if (scope.canBeArrowParameterDeclaration())
        scope.type === 2 && scope.recordDeclarationError(Errors.AwaitBindingIdentifier, at);
      else if (!scope.isInitializer())
        return;
    }
  }
  validateAsPattern() {
    let {
      stack
    } = this, currentScope = stack[stack.length - 1];
    currentScope.canBeArrowParameterDeclaration() && currentScope.iterateErrors((toParseError, key2) => {
      this.parser.raise(toParseError, key2);
      for (let i = stack.length - 2; ; i--) {
        let scope = stack[i];
        if (scope.canBeArrowParameterDeclaration())
          scope.clearDeclarationError(key2);
        else if (!scope.isInitializer())
          break;
      }
    });
  }
};
function newArrowHeadScope() {
  return new ArrowHeadParsingScope(1);
}
function newAsyncArrowScope() {
  return new ArrowHeadParsingScope(2);
}
var sharedExpressionScope = new ExpressionScope(), parameterDeclarationScope = new ExpressionScope(3), initializerScope = new ExpressionScope(4), ProductionParameterHandler = class {
  stacks = [];
  enter(flags) {
    this.stacks.push(flags);
  }
  exit() {
    this.stacks.pop();
  }
  currentFlags() {
    return this.stacks[this.stacks.length - 1];
  }
  get hasAwait() {
    return (this.currentFlags() & 2) > 0;
  }
  get allowsTopLevelAwait() {
    return (this.currentFlags() & 32) > 0;
  }
  get hasYield() {
    return (this.currentFlags() & 1) > 0;
  }
  get hasReturn() {
    return (this.currentFlags() & 4) > 0;
  }
  get hasIn() {
    return (this.currentFlags() & 8) > 0;
  }
  get inFSharpPipelineDirectBody() {
    return (this.currentFlags() & 16) === 0;
  }
};
function functionFlags(isAsync, isGenerator) {
  return (isAsync ? 2 : 0) | (isGenerator ? 1 : 0);
}
var UtilParser = class extends Tokenizer {
  addExtra(node, key2, value, enumerable = !0) {
    if (!node) return;
    let {
      extra
    } = node;
    extra == null && (extra = {}, node.extra = extra), enumerable ? extra[key2] = value : Object.defineProperty(extra, key2, {
      enumerable,
      value
    });
  }
  isContextual(token) {
    return this.state.type === token && !this.state.containsEsc;
  }
  isUnparsedContextual(nameStart, name2) {
    if (this.input.startsWith(name2, nameStart)) {
      let nextCh = this.input.charCodeAt(nameStart + name2.length);
      return !(isIdentifierChar(nextCh) || nextCh === 92 || (nextCh & 64512) === 55296);
    }
    return !1;
  }
  isLookaheadContextual(name2) {
    let next = this.nextTokenStart();
    return this.isUnparsedContextual(next, name2);
  }
  eatContextual(token) {
    return this.isContextual(token) ? (this.next(), !0) : !1;
  }
  expectContextual(token, toParseError) {
    if (!this.eatContextual(token)) {
      if (toParseError != null)
        throw this.raise(toParseError, this.state.startLoc);
      this.unexpected(null, token);
    }
  }
  canInsertSemicolon() {
    return this.match(138) || this.match(4) || this.hasPrecedingLineBreak();
  }
  hasPrecedingLineBreak() {
    return hasNewLine(this.input, this.offsetToSourcePos(this.state.lastTokEndLoc.index), this.state.start);
  }
  hasFollowingLineBreak() {
    return hasNewLine(this.input, this.state.end, this.nextTokenStart());
  }
  isLineTerminator() {
    return this.eat(9) || this.canInsertSemicolon();
  }
  semicolon(allowAsi = !0) {
    (allowAsi ? this.isLineTerminator() : this.eat(9)) || this.raise(Errors.MissingSemicolon, this.state.lastTokEndLoc);
  }
  expect(type, loc) {
    this.eat(type) || this.unexpected(loc, type);
  }
  snapshotScopeStacks() {
    return {
      scopeDepth: this.scope.scopeStack.length,
      prodParamDepth: this.prodParam.stacks.length,
      classScopeDepth: this.classScope.stack.length,
      expressionScopeDepth: this.expressionScope.stack.length
    };
  }
  restoreScopeStacks(snapshot) {
    let {
      scope
    } = this;
    for (; scope.scopeStack.length > snapshot.scopeDepth; ) scope.exit();
    this.prodParam.stacks.length = snapshot.prodParamDepth, this.classScope.stack.length = snapshot.classScopeDepth, this.expressionScope.stack.length = snapshot.expressionScopeDepth;
  }
  tryParse(fn, oldState = this.state.clone()) {
    let abortSignal = {
      node: null
    }, scopeStacksSnapshot = this.snapshotScopeStacks();
    try {
      let node = fn((node2 = null) => {
        throw abortSignal.node = node2, abortSignal;
      });
      if (this.state.errors.length > oldState.errors.length) {
        let failState = this.state;
        return this.state = oldState, this.state.tokensLength = failState.tokensLength, {
          node,
          error: failState.errors[oldState.errors.length],
          thrown: !1,
          aborted: !1,
          failState
        };
      }
      return {
        node,
        error: null,
        thrown: !1,
        aborted: !1,
        failState: null
      };
    } catch (error) {
      let failState = this.state;
      if (this.state = oldState, this.restoreScopeStacks(scopeStacksSnapshot), error instanceof SyntaxError)
        return {
          node: null,
          error,
          thrown: !0,
          aborted: !1,
          failState
        };
      if (error === abortSignal)
        return {
          node: abortSignal.node,
          error: null,
          thrown: !1,
          aborted: !0,
          failState
        };
      throw error;
    }
  }
  checkExpressionErrors(refExpressionErrors, andThrow) {
    if (!refExpressionErrors) return !1;
    let {
      shorthandAssignLoc,
      doubleProtoLoc,
      privateKeyLoc,
      optionalParametersLoc,
      voidPatternLoc
    } = refExpressionErrors, hasErrors = !!shorthandAssignLoc || !!doubleProtoLoc || !!optionalParametersLoc || !!privateKeyLoc || !!voidPatternLoc;
    if (!andThrow)
      return hasErrors;
    shorthandAssignLoc != null && this.raise(Errors.InvalidCoverInitializedName, shorthandAssignLoc), doubleProtoLoc != null && this.raise(Errors.DuplicateProto, doubleProtoLoc), privateKeyLoc != null && this.raise(Errors.UnexpectedPrivateField, privateKeyLoc), optionalParametersLoc != null && this.unexpected(optionalParametersLoc), voidPatternLoc != null && this.raise(Errors.InvalidCoverDiscardElement, voidPatternLoc);
  }
  isLiteralPropertyName() {
    return tokenIsLiteralPropertyName(this.state.type);
  }
  isPrivateName(node) {
    return node.type === "PrivateName";
  }
  getPrivateNameSV(node) {
    return node.id.name;
  }
  hasPropertyAsPrivateName(node) {
    return (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") && this.isPrivateName(node.property);
  }
  isObjectProperty(node) {
    return node.type === "ObjectProperty";
  }
  isObjectMethod(node) {
    return node.type === "ObjectMethod";
  }
  initializeScopes(inModule = this.options.sourceType === "module") {
    let oldLabels = this.state.labels;
    this.state.labels = [];
    let oldExportedIdentifiers = this.exportedIdentifiers;
    this.exportedIdentifiers = /* @__PURE__ */ new Set();
    let oldInModule = this.inModule;
    this.inModule = inModule;
    let oldScope = this.scope, ScopeHandler2 = this.getScopeHandler();
    this.scope = new ScopeHandler2(this, inModule);
    let oldProdParam = this.prodParam;
    this.prodParam = new ProductionParameterHandler();
    let oldClassScope = this.classScope;
    this.classScope = new ClassScopeHandler(this);
    let oldExpressionScope = this.expressionScope;
    return this.expressionScope = new ExpressionScopeHandler(this), () => {
      this.state.labels = oldLabels, this.exportedIdentifiers = oldExportedIdentifiers, this.inModule = oldInModule, this.scope = oldScope, this.prodParam = oldProdParam, this.classScope = oldClassScope, this.expressionScope = oldExpressionScope;
    };
  }
  enterInitialScopes() {
    let paramFlags = 0;
    (this.inModule || this.optionFlags & 1) && (paramFlags |= 34), this.optionFlags & 32 && (paramFlags |= 1);
    let isCommonJS = !this.inModule && this.options.sourceType === "commonjs";
    (isCommonJS || this.optionFlags & 2) && (paramFlags |= 4), this.prodParam.enter(paramFlags);
    let scopeFlags = isCommonJS ? 514 : 1;
    this.optionFlags & 4 && (scopeFlags |= 512), this.optionFlags & 16 && (scopeFlags |= 48), this.scope.enter(scopeFlags);
  }
  checkDestructuringPrivate(refExpressionErrors) {
    let {
      privateKeyLoc
    } = refExpressionErrors;
    privateKeyLoc !== null && this.expectPlugin("destructuringPrivate", privateKeyLoc);
  }
}, ExpressionErrors = class {
  shorthandAssignLoc = null;
  doubleProtoLoc = null;
  privateKeyLoc = null;
  optionalParametersLoc = null;
  voidPatternLoc = null;
}, Node = class {
  constructor(optionFlags, filename, pos, loc) {
    this.start = pos, this.end = 0, loc !== void 0 && (this.loc = new SourceLocation(loc)), optionFlags & 128 && (this.range = [pos, 0]), loc !== void 0 && filename && (this.loc.filename = filename);
  }
  type = "";
}, NodePrototype = Node.prototype, NodeUtils = class extends UtilParser {
  createPosition(loc) {
    return loc;
  }
  startNode() {
    return this.startNodeAt(this.state.startLoc);
  }
  startNodeAt(loc) {
    this.setLoc(loc);
    let {
      optionFlags,
      filename
    } = this;
    return optionFlags & 256 ? new Node(optionFlags, filename, loc.index, this.createPosition(loc)) : new Node(optionFlags, filename, loc.index);
  }
  startNodeAtNode(type) {
    let {
      optionFlags,
      filename
    } = this;
    return optionFlags & 256 ? new Node(optionFlags, filename, type.start, type.loc.start) : new Node(optionFlags, filename, type.start);
  }
  finishNode(node, type) {
    return this.finishNodeAt(node, type, this.state.lastTokEndLoc);
  }
  finishNodeAt(node, type, endLoc) {
    node.type = type, node.end = endLoc.index;
    let {
      optionFlags
    } = this;
    return optionFlags & 256 && (node.loc.end = this.createPosition(endLoc)), optionFlags & 128 && (node.range[1] = endLoc.index), optionFlags & 8192 && this.processComment(node), node;
  }
  finishNodeAtNode(node, type, endNode) {
    node.type = type, node.end = endNode.end;
    let {
      optionFlags
    } = this;
    return optionFlags & 256 && (node.loc.end = endNode.loc.end), optionFlags & 128 && (node.range[1] = node.end), optionFlags & 8192 && this.processComment(node), node;
  }
  resetStartLocation(node, startLoc) {
    node.start = startLoc.index;
    let {
      optionFlags
    } = this;
    optionFlags & 256 && (node.loc.start = this.createPosition(startLoc)), optionFlags & 128 && (node.range[0] = startLoc.index);
  }
  resetEndLocation(node, endLoc = this.state.lastTokEndLoc) {
    node.end = endLoc.index;
    let {
      optionFlags
    } = this;
    optionFlags & 256 && (node.loc.end = this.createPosition(endLoc)), optionFlags & 128 && (node.range[1] = endLoc.index);
  }
  resetStartLocationFromNode(node, locationNode) {
    node.start = locationNode.start;
    let {
      optionFlags
    } = this;
    optionFlags & 256 && (node.loc.start = locationNode.loc.start), optionFlags & 128 && (node.range[0] = locationNode.start);
  }
  resetEndLocationFromNode(node, locationNode) {
    node.end = locationNode.end;
    let {
      optionFlags
    } = this;
    optionFlags & 256 && (node.loc.end = locationNode.loc.end), optionFlags & 128 && (node.range[1] = locationNode.end);
  }
  castNodeTo(node, type) {
    return node.type = type, node;
  }
  cloneIdentifier(node) {
    let {
      type,
      start,
      end,
      loc,
      range,
      name: name2
    } = node, cloned = Object.create(NodePrototype);
    return cloned.type = type, cloned.start = start, cloned.end = end, cloned.loc = loc, cloned.range = range, cloned.name = name2, node.extra && (cloned.extra = node.extra), cloned;
  }
  cloneStringLiteral(node) {
    let {
      type,
      start,
      end,
      loc,
      range,
      extra
    } = node, cloned = Object.create(NodePrototype);
    return cloned.type = type, cloned.start = start, cloned.end = end, cloned.loc = loc, cloned.range = range, cloned.extra = extra, cloned.value = node.value, cloned;
  }
}, unwrapParenthesizedExpression = (node) => node.type === "ParenthesizedExpression" ? unwrapParenthesizedExpression(node.expression) : node, LValParser = class extends NodeUtils {
  raiseOnce(toParseError, node) {
    let {
      errors
    } = this.state, length = errors.length, error = this.raise(toParseError, node);
    if (errors.length !== length) {
      for (let i = length - 1; i >= 0; i--)
        if (errors[i].pos === error.pos && errors[i].reasonCode === error.reasonCode) {
          errors.pop();
          return;
        }
    }
  }
  toAssignable(node, isLHS = !1) {
    let parenthesized;
    switch ((node.type === "ParenthesizedExpression" || node.extra?.parenthesized) && (parenthesized = unwrapParenthesizedExpression(node), isLHS ? parenthesized.type === "Identifier" ? this.expressionScope.recordArrowParameterBindingError(Errors.InvalidParenthesizedAssignment, node) : parenthesized.type !== "CallExpression" && parenthesized.type !== "MemberExpression" && !this.isOptionalMemberExpression(parenthesized) && this.raiseOnce(Errors.InvalidParenthesizedAssignment, node) : this.raiseOnce(Errors.InvalidParenthesizedAssignment, node)), node.type) {
      case "Identifier":
      case "ObjectPattern":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "RestElement":
      case "VoidPattern":
        break;
      case "ObjectExpression":
        this.castNodeTo(node, "ObjectPattern");
        for (let i = 0, length = node.properties.length, last = length - 1; i < length; i++) {
          let prop = node.properties[i], isLast = i === last;
          this.toAssignableObjectExpressionProp(prop, isLast, isLHS), isLast && prop.type === "RestElement" && node.extra?.trailingCommaLoc && this.raise(Errors.RestTrailingComma, node.extra.trailingCommaLoc);
        }
        break;
      case "ObjectProperty": {
        let {
          key: key2,
          value
        } = node;
        this.isPrivateName(key2) && this.classScope.usePrivateName(this.getPrivateNameSV(key2), key2.start), this.toAssignable(value, isLHS);
        break;
      }
      case "SpreadElement":
        throw new Error("Internal @babel/parser error (this is a bug, please report it). SpreadElement should be converted by .toAssignable's caller.");
      case "ArrayExpression":
        this.castNodeTo(node, "ArrayPattern"), this.toAssignableList(node.elements, node.extra?.trailingCommaLoc, isLHS);
        break;
      case "AssignmentExpression":
        node.operator !== "=" && this.raise(Errors.MissingEqInAssignment, this.optionFlags & 256 ? node.left.loc.end : node.left), this.castNodeTo(node, "AssignmentPattern"), delete node.operator, node.left.type === "VoidPattern" && this.raise(Errors.VoidPatternInitializer, node.left), this.toAssignable(node.left, isLHS);
        break;
      case "ParenthesizedExpression":
        this.toAssignable(parenthesized, isLHS);
        break;
    }
  }
  toAssignableObjectExpressionProp(prop, isLast, isLHS) {
    if (prop.type === "ObjectMethod")
      this.raise(prop.kind === "get" || prop.kind === "set" ? Errors.PatternHasAccessor : Errors.PatternHasMethod, prop.key);
    else if (prop.type === "SpreadElement") {
      this.castNodeTo(prop, "RestElement");
      let arg = prop.argument;
      this.checkToRestConversion(arg, !1), this.toAssignable(arg, isLHS), isLast || this.raise(Errors.RestTrailingComma, prop);
    } else
      this.toAssignable(prop, isLHS);
  }
  toAssignableList(exprList, trailingCommaLoc, isLHS) {
    let end = exprList.length - 1;
    for (let i = 0; i <= end; i++) {
      let elt = exprList[i];
      elt && (this.toAssignableListItem(exprList, i, isLHS), elt.type === "RestElement" && (i < end ? this.raise(Errors.RestTrailingComma, elt) : trailingCommaLoc && this.raise(Errors.RestTrailingComma, trailingCommaLoc)));
    }
  }
  toAssignableListItem(exprList, index, isLHS) {
    let node = exprList[index];
    if (node.type === "SpreadElement") {
      this.castNodeTo(node, "RestElement");
      let arg = node.argument;
      this.checkToRestConversion(arg, !0), this.toAssignable(arg, isLHS);
    } else
      this.toAssignable(node, isLHS);
  }
  isAssignable(node, isBinding) {
    switch (node.type) {
      case "Identifier":
      case "ObjectPattern":
      case "ArrayPattern":
      case "AssignmentPattern":
      case "RestElement":
      case "VoidPattern":
        return !0;
      case "ObjectExpression": {
        let last = node.properties.length - 1;
        return node.properties.every((prop, i) => prop.type !== "ObjectMethod" && (i === last || prop.type !== "SpreadElement") && this.isAssignable(prop, isBinding));
      }
      case "ObjectProperty":
        return this.isAssignable(node.value, isBinding);
      case "SpreadElement":
        return this.isAssignable(node.argument, isBinding);
      case "ArrayExpression":
        return node.elements.every((element) => element === null || this.isAssignable(element, isBinding));
      case "AssignmentExpression":
        return node.operator === "=" && (!isBinding || this.isAssignable(node.left, isBinding));
      case "ParenthesizedExpression":
        return this.isAssignable(node.expression, isBinding);
      case "MemberExpression":
      case "OptionalMemberExpression":
        return !isBinding;
      default:
        return !1;
    }
  }
  toReferencedList(exprList, isParenthesizedExpr) {
    return exprList;
  }
  parseSpread(refExpressionErrors) {
    let node = this.startNode();
    return this.next(), node.argument = this.parseMaybeAssignAllowIn(refExpressionErrors), this.finishNode(node, "SpreadElement");
  }
  parseRestBinding() {
    let node = this.startNode();
    this.next();
    let argument = this.parseBindingAtom();
    return argument.type === "VoidPattern" && this.raise(Errors.UnexpectedVoidPattern, argument), node.argument = argument, this.finishNode(node, "RestElement");
  }
  parseBindingAtom() {
    switch (this.state.type) {
      case 0: {
        let node = this.startNode();
        return this.next(), node.elements = this.parseBindingList(1, 93, 1), this.finishNode(node, "ArrayPattern");
      }
      case 2:
        return this.parseObjectLike(4, !0);
      case 84:
        return this.parseVoidPattern(null);
    }
    return this.parseIdentifier();
  }
  parseBindingList(close, closeCharCode, flags) {
    let allowEmpty = flags & 1, elts = [], first = !0;
    for (; !this.eat(close); )
      if (first ? first = !1 : this.expect(8), allowEmpty && this.match(8))
        elts.push(null);
      else {
        if (this.eat(close))
          break;
        if (this.match(17)) {
          let rest = this.parseRestBinding();
          if (flags & 2 && (rest = this.parseFunctionParamType(rest)), elts.push(rest), !this.checkCommaAfterRest(closeCharCode)) {
            this.expect(close);
            break;
          }
        } else {
          let decorators = [];
          if (flags & 2)
            for (this.match(22) && this.hasPlugin("decorators") && this.raise(Errors.UnsupportedParameterDecorator, this.state.startLoc); this.match(22); )
              decorators.push(this.parseDecorator());
          elts.push(this.parseBindingElement(flags, decorators));
        }
      }
    return elts;
  }
  parseBindingRestProperty(prop) {
    return this.next(), this.hasPlugin("discardBinding") && this.match(84) ? (prop.argument = this.parseVoidPattern(null), this.raise(Errors.UnexpectedVoidPattern, prop.argument)) : prop.argument = this.parseIdentifier(), this.checkCommaAfterRest(125), this.finishNode(prop, "RestElement");
  }
  parseBindingProperty() {
    let {
      type,
      startLoc
    } = this.state;
    if (type === 17)
      return this.parseBindingRestProperty(this.startNode());
    let prop = this.startNode();
    return type === 137 ? (this.expectPlugin("destructuringPrivate", startLoc), this.classScope.usePrivateName(this.state.value, startLoc), prop.key = this.parsePrivateName()) : this.parsePropertyName(prop), prop.method = !1, this.parseObjPropValue(prop, startLoc, !1, !1, !0, !1);
  }
  parseBindingElement(flags, decorators) {
    let {
      startLoc
    } = this.state, left = this.parseMaybeDefault();
    return flags & 2 && this.parseFunctionParamType(left), decorators.length && (left.decorators = decorators, this.resetStartLocationFromNode(left, decorators[0])), this.parseMaybeDefault(startLoc, left);
  }
  parseFunctionParamType(param) {
    return param;
  }
  parseMaybeDefault(startLoc, left) {
    if (startLoc ??= this.state.startLoc, left = left ?? this.parseBindingAtom(), !this.eat(25)) return left;
    let node = this.startNodeAt(startLoc);
    return left.type === "VoidPattern" && this.raise(Errors.VoidPatternInitializer, left), node.left = left, node.right = this.parseMaybeAssignAllowIn(), this.finishNode(node, "AssignmentPattern");
  }
  isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding) {
    switch (type) {
      case "AssignmentPattern":
        return "left";
      case "RestElement":
        return "argument";
      case "ObjectProperty":
        return "value";
      case "ParenthesizedExpression":
        return "expression";
      case "ArrayPattern":
        return "elements";
      case "ObjectPattern":
        return "properties";
      case "VoidPattern":
        return !0;
      case "CallExpression":
        if (!disallowCallExpression && !this.state.strict && this.optionFlags & 16384)
          return !0;
    }
    return !1;
  }
  isOptionalMemberExpression(expression) {
    return expression.type === "OptionalMemberExpression";
  }
  checkLVal(expression, ancestor, binding = 64, checkClashes, strictModeChanged = !1, hasParenthesizedAncestor = !1, disallowCallExpression = !1) {
    let type = expression.type;
    if (type === "Identifier") {
      this.checkIdentifier(expression, binding, strictModeChanged, checkClashes);
      return;
    }
    if (this.isObjectMethod(expression)) return;
    let isOptionalMemberExpression = this.isOptionalMemberExpression(expression);
    if (isOptionalMemberExpression || type === "MemberExpression") {
      isOptionalMemberExpression && (this.expectPlugin("optionalChainingAssign", expression.start), ancestor.type !== "AssignmentExpression" && this.raise(Errors.InvalidLhsOptionalChaining, expression, {
        ancestor
      })), binding !== 64 && this.raise(Errors.InvalidPropertyBindingPattern, expression);
      return;
    }
    type === "VoidPattern" && ancestor.type === "CatchClause" && this.raise(Errors.VoidPatternCatchClauseParam, expression);
    let unwrappedExpression = unwrapParenthesizedExpression(expression);
    disallowCallExpression ||= binding !== 64 || unwrappedExpression.type === "CallExpression" && (unwrappedExpression.callee.type === "Import" || unwrappedExpression.callee.type === "Super");
    let validity = this.isValidLVal(type, disallowCallExpression, !(hasParenthesizedAncestor || expression.extra?.parenthesized) && ancestor.type === "AssignmentExpression", binding);
    if (validity === !0) return;
    if (validity === !1) {
      let ParseErrorClass = binding === 64 ? Errors.InvalidLhs : Errors.InvalidLhsBinding;
      this.raise(ParseErrorClass, expression, {
        ancestor
      });
      return;
    }
    let key2, isParenthesizedExpression;
    typeof validity == "string" ? (key2 = validity, isParenthesizedExpression = type === "ParenthesizedExpression") : [key2, isParenthesizedExpression] = validity;
    let nextAncestor = type === "ArrayPattern" || type === "ObjectPattern" ? {
      type
    } : ancestor, val = expression[key2];
    if (Array.isArray(val))
      for (let child of val)
        child && this.checkLVal(child, nextAncestor, binding, checkClashes, strictModeChanged, isParenthesizedExpression, !0);
    else val && this.checkLVal(val, nextAncestor, binding, checkClashes, strictModeChanged, isParenthesizedExpression, disallowCallExpression);
  }
  checkIdentifier(at, bindingType, strictModeChanged = !1, checkClashes) {
    if (this.checkStrictBindReservedWord(at, bindingType, strictModeChanged), bindingType & 8192 && at.name === "let" && this.raise(Errors.LetInLexicalBinding, at), bindingType & 64 || this.declareNameFromIdentifier(at, bindingType), checkClashes) {
      let size = checkClashes.size;
      checkClashes.add(at.name), checkClashes.size === size && this.raise(Errors.ParamDupe, at);
    }
  }
  checkStrictBindReservedWord(at, bindingType, strictModeChanged = !1) {
    this.state.strict && (strictModeChanged ? isStrictBindReservedWord(at.name, this.inModule) : isStrictBindOnlyReservedWord(at.name)) && (bindingType === 64 ? this.raise(Errors.StrictEvalArguments, at, {
      referenceName: at.name
    }) : this.raise(Errors.StrictEvalArgumentsBinding, at, {
      bindingName: at.name
    }));
  }
  declareNameFromIdentifier(identifier, binding) {
    this.scope.declareName(identifier.name, binding, identifier.start);
  }
  checkToRestConversion(node, allowPattern) {
    switch (node.type) {
      case "ParenthesizedExpression":
        this.checkToRestConversion(node.expression, allowPattern);
        break;
      case "Identifier":
      case "MemberExpression":
        break;
      case "ArrayExpression":
      case "ObjectExpression":
        if (allowPattern) break;
      default:
        this.raise(Errors.InvalidRestAssignmentPattern, node);
    }
  }
  checkCommaAfterRest(close) {
    return this.match(8) ? (this.raise(this.lookaheadCharCode() === close ? Errors.RestTrailingComma : Errors.ElementAfterRest, this.state.startLoc), !0) : !1;
  }
}, reservedTypes = /* @__PURE__ */ new Set(["_", "any", "bool", "boolean", "empty", "extends", "false", "interface", "mixed", "null", "number", "static", "string", "true", "typeof", "void"]), FlowErrorTemplates = {
  AmbiguousConditionalArrow: "Ambiguous expression: wrap the arrow functions in parentheses to disambiguate.",
  AmbiguousDeclareModuleKind: "Found both `declare module.exports` and `declare export` in the same module. Modules can only have 1 since they are either an ES module or they are a CommonJS module.",
  AssignReservedType: ({
    reservedType
  }) => `Cannot overwrite reserved type ${reservedType}.`,
  DeclareClassElement: "The `declare` modifier can only appear on class fields.",
  DeclareClassFieldInitializer: "Initializers are not allowed in fields with the `declare` modifier.",
  DuplicateDeclareModuleExports: "Duplicate `declare module.exports` statement.",
  EnumBooleanMemberNotInitialized: ({
    memberName,
    enumName
  }) => `Boolean enum members need to be initialized. Use either \`${memberName} = true,\` or \`${memberName} = false,\` in enum \`${enumName}\`.`,
  EnumDuplicateMemberName: ({
    memberName,
    enumName
  }) => `Enum member names need to be unique, but the name \`${memberName}\` has already been used before in enum \`${enumName}\`.`,
  EnumInconsistentMemberValues: ({
    enumName
  }) => `Enum \`${enumName}\` has inconsistent member initializers. Either use no initializers, or consistently use literals (either booleans, numbers, or strings) for all member initializers.`,
  EnumInvalidExplicitType: ({
    invalidEnumType,
    enumName
  }) => `Enum type \`${invalidEnumType}\` is not valid. Use one of \`boolean\`, \`number\`, \`string\`, or \`symbol\` in enum \`${enumName}\`.`,
  EnumInvalidExplicitTypeUnknownSupplied: ({
    enumName
  }) => `Supplied enum type is not valid. Use one of \`boolean\`, \`number\`, \`string\`, or \`symbol\` in enum \`${enumName}\`.`,
  EnumInvalidMemberInitializerPrimaryType: ({
    enumName,
    memberName,
    explicitType
  }) => `Enum \`${enumName}\` has type \`${explicitType}\`, so the initializer of \`${memberName}\` needs to be a ${explicitType} literal.`,
  EnumInvalidMemberInitializerSymbolType: ({
    enumName,
    memberName
  }) => `Symbol enum members cannot be initialized. Use \`${memberName},\` in enum \`${enumName}\`.`,
  EnumInvalidMemberInitializerUnknownType: ({
    enumName,
    memberName
  }) => `The enum member initializer for \`${memberName}\` needs to be a literal (either a boolean, number, or string) in enum \`${enumName}\`.`,
  EnumInvalidMemberName: ({
    enumName,
    memberName,
    suggestion
  }) => `Enum member names cannot start with lowercase 'a' through 'z'. Instead of using \`${memberName}\`, consider using \`${suggestion}\`, in enum \`${enumName}\`.`,
  EnumNumberMemberNotInitialized: ({
    enumName,
    memberName
  }) => `Number enum members need to be initialized, e.g. \`${memberName} = 1\` in enum \`${enumName}\`.`,
  EnumStringMemberInconsistentlyInitialized: ({
    enumName
  }) => `String enum members need to consistently either all use initializers, or use no initializers, in enum \`${enumName}\`.`,
  GetterMayNotHaveThisParam: "A getter cannot have a `this` parameter.",
  ImportTypeShorthandOnlyInPureImport: "The `type` and `typeof` keywords on named imports can only be used on regular `import` statements. It cannot be used with `import type` or `import typeof` statements.",
  InexactInsideExact: "Explicit inexact syntax cannot appear inside an explicit exact object type.",
  InexactInsideNonObject: "Explicit inexact syntax cannot appear in class or interface definitions.",
  InexactVariance: "Explicit inexact syntax cannot have variance.",
  InvalidNonTypeImportInDeclareModule: "Imports within a `declare module` body must always be `import type` or `import typeof`.",
  MissingTypeParamDefault: "Type parameter declaration needs a default, since a preceding type parameter declaration has a default.",
  NestedDeclareModule: "`declare module` cannot be used inside another `declare module`.",
  NestedFlowComment: "Cannot have a flow comment inside another flow comment.",
  PatternIsOptional: {
    message: "A binding pattern parameter cannot be optional in an implementation signature."
  },
  SetterMayNotHaveThisParam: "A setter cannot have a `this` parameter.",
  SpreadVariance: "Spread properties cannot have variance.",
  ThisParamAnnotationRequired: "A type annotation is required for the `this` parameter.",
  ThisParamBannedInConstructor: "Constructors cannot have a `this` parameter; constructors don't bind `this` like other functions.",
  ThisParamMayNotBeOptional: "The `this` parameter cannot be optional.",
  ThisParamMustBeFirst: "The `this` parameter must be the first function parameter.",
  ThisParamNoDefault: "The `this` parameter may not have a default value.",
  TypeBeforeInitializer: "Type annotations must come before default assignments, e.g. instead of `age = 25: number` use `age: number = 25`.",
  TypeCastInPattern: "The type cast expression is expected to be wrapped with parenthesis.",
  UnexpectedExplicitInexactInObject: "Explicit inexact syntax must appear at the end of an inexact object.",
  UnexpectedReservedType: ({
    reservedType
  }) => `Unexpected reserved type ${reservedType}.`,
  UnexpectedReservedUnderscore: "`_` is only allowed as a type argument to call or new.",
  UnexpectedSpaceBetweenModuloChecks: "Spaces between `%` and `checks` are not allowed here.",
  UnexpectedSpreadType: "Spread operator cannot appear in class or interface definitions.",
  UnexpectedSubtractionOperand: 'Unexpected token, expected "number" or "bigint".',
  UnexpectedTokenAfterTypeParameter: "Expected an arrow function after this type parameter declaration.",
  UnexpectedTypeParameterBeforeAsyncArrowFunction: "Type parameters must come after the async keyword, e.g. instead of `<T> async () => {}`, use `async <T>() => {}`.",
  UnsupportedDeclareExportKind: ({
    unsupportedExportKind,
    suggestion
  }) => `\`declare export ${unsupportedExportKind}\` is not supported. Use \`${suggestion}\` instead.`,
  UnsupportedStatementInDeclareModule: "Only declares and type imports are allowed inside declare module.",
  UnterminatedFlowComment: "Unterminated flow-comment."
}, FlowErrors = ParseErrorEnum`flow`(FlowErrorTemplates);
function isEsModuleType(bodyElement) {
  return bodyElement.type === "DeclareExportAllDeclaration" || bodyElement.type === "DeclareExportDeclaration" && (!bodyElement.declaration || bodyElement.declaration.type !== "TypeAlias" && bodyElement.declaration.type !== "InterfaceDeclaration");
}
function hasTypeImportKind(node) {
  return node.importKind === "type" || node.importKind === "typeof";
}
var exportSuggestions = {
  const: "declare export var",
  let: "declare export var",
  type: "export type",
  interface: "export interface"
};
function partition(list, test) {
  let list1 = [], list2 = [];
  for (let i = 0; i < list.length; i++)
    (test(list[i], i, list) ? list1 : list2).push(list[i]);
  return [list1, list2];
}
var FLOW_PRAGMA_REGEX = /\*?\s*@((?:no)?flow)\b/, flow = (superClass) => class extends superClass {
  flowPragma = void 0;
  getScopeHandler() {
    return FlowScopeHandler;
  }
  shouldParseTypes() {
    return this.getPluginOption("flow", "all") || this.flowPragma === "flow";
  }
  finishToken(type, val) {
    type !== 133 && type !== 9 && type !== 24 && this.flowPragma === void 0 && (this.flowPragma = null), super.finishToken(type, val);
  }
  addComment(comment) {
    if (this.flowPragma === void 0) {
      let matches = FLOW_PRAGMA_REGEX.exec(comment.value);
      if (matches) if (matches[1] === "flow")
        this.flowPragma = "flow";
      else if (matches[1] === "noflow")
        this.flowPragma = "noflow";
      else
        throw new Error("Unexpected flow pragma");
    }
    super.addComment(comment);
  }
  flowParseTypeInitialiser(tok) {
    let oldInType = this.state.inType;
    this.state.inType = !0, this.expect(tok || 10);
    let type = this.flowParseType();
    return this.state.inType = oldInType, type;
  }
  flowParsePredicate() {
    let node = this.startNode(), moduloLoc = this.state.startLoc;
    return this.next(), this.expectContextual(109), this.state.lastTokStartLoc.index > moduloLoc.index + 1 && this.raise(FlowErrors.UnexpectedSpaceBetweenModuloChecks, moduloLoc), this.eat(6) ? (node.value = super.parseExpression(), this.expect(7), this.finishNode(node, "DeclaredPredicate")) : this.finishNode(node, "InferredPredicate");
  }
  flowParseTypeAndPredicateInitialiser(allowLonePredicate) {
    let oldInType = this.state.inType;
    this.state.inType = !0, this.expect(10);
    let type = null, predicate = null;
    return allowLonePredicate && this.match(50) ? (this.state.inType = oldInType, predicate = this.flowParsePredicate()) : (type = this.flowParseType(), this.state.inType = oldInType, this.match(50) && (predicate = this.flowParsePredicate())), [type, predicate];
  }
  flowParseDeclareClass(node) {
    return this.next(), this.flowParseInterfaceish(node, !0), this.finishNode(node, "DeclareClass");
  }
  flowParseDeclareFunction(node) {
    this.next();
    let id = node.id = this.parseIdentifier(), typeNode = this.startNode(), typeContainer = this.startNode();
    this.match(43) ? typeNode.typeParameters = this.flowParseTypeParameterDeclaration() : typeNode.typeParameters = null, this.expect(6);
    let tmp = this.flowParseFunctionTypeParams();
    return typeNode.params = tmp.params, typeNode.rest = tmp.rest, typeNode.this = tmp._this, this.expect(7), [typeNode.returnType, node.predicate] = this.flowParseTypeAndPredicateInitialiser(!1), typeContainer.typeAnnotation = this.finishNode(typeNode, "FunctionTypeAnnotation"), id.typeAnnotation = this.finishNode(typeContainer, "TypeAnnotation"), this.resetEndLocation(id), this.semicolon(), this.scope.declareName(node.id.name, 2048, node.id.start), this.finishNode(node, "DeclareFunction");
  }
  flowParseDeclare(node, insideModule) {
    if (this.match(76))
      return this.flowParseDeclareClass(node);
    if (this.match(64))
      return this.flowParseDeclareFunction(node);
    if (this.match(70))
      return this.flowParseDeclareVariable(node);
    if (this.eatContextual(126))
      return this.match(12) ? this.flowParseDeclareModuleExports(node) : (insideModule && this.raise(FlowErrors.NestedDeclareModule, this.state.lastTokStartLoc), this.flowParseDeclareModule(node));
    if (this.isContextual(129))
      return this.flowParseDeclareTypeAlias(node);
    if (this.isContextual(130))
      return this.flowParseDeclareOpaqueType(node);
    if (this.isContextual(128))
      return this.flowParseDeclareInterface(node);
    if (this.match(78))
      return this.flowParseDeclareExportDeclaration(node, insideModule);
    throw this.unexpected();
  }
  flowParseDeclareVariable(node) {
    return this.next(), node.id = this.flowParseTypeAnnotatableIdentifier(), this.scope.declareName(node.id.name, 5, node.id.start), this.semicolon(), this.finishNode(node, "DeclareVariable");
  }
  flowParseDeclareModule(node) {
    this.scope.enter(0), this.match(133) ? node.id = super.parseExprAtom() : node.id = this.parseIdentifier();
    let bodyNode = this.startNode(), body = bodyNode.body = [];
    for (this.expect(2); !this.match(4); ) {
      let bodyNode2 = this.startNode();
      this.match(79) ? (this.next(), !this.isContextual(129) && !this.match(83) && this.raise(FlowErrors.InvalidNonTypeImportInDeclareModule, this.state.lastTokStartLoc), body.push(super.parseImport(bodyNode2))) : (this.expectContextual(124, FlowErrors.UnsupportedStatementInDeclareModule), body.push(this.flowParseDeclare(bodyNode2, !0)));
    }
    this.scope.exit(), this.expect(4), node.body = this.finishNode(bodyNode, "BlockStatement");
    let kind2 = null, hasModuleExport = !1;
    return body.forEach((bodyElement) => {
      isEsModuleType(bodyElement) ? (kind2 === "CommonJS" && this.raise(FlowErrors.AmbiguousDeclareModuleKind, bodyElement), kind2 = "ES") : bodyElement.type === "DeclareModuleExports" && (hasModuleExport && this.raise(FlowErrors.DuplicateDeclareModuleExports, bodyElement), kind2 === "ES" && this.raise(FlowErrors.AmbiguousDeclareModuleKind, bodyElement), kind2 = "CommonJS", hasModuleExport = !0);
    }), node.kind = kind2 || "CommonJS", this.finishNode(node, "DeclareModule");
  }
  flowParseDeclareExportDeclaration(node, insideModule) {
    if (this.expect(78), this.eat(61))
      return this.match(64) || this.match(76) ? node.declaration = this.flowParseDeclare(this.startNode()) : (node.declaration = this.flowParseType(), this.semicolon()), node.default = !0, this.finishNode(node, "DeclareExportDeclaration");
    if (this.match(71) || this.isLet() || (this.isContextual(129) || this.isContextual(128)) && !insideModule) {
      let label = this.state.value;
      throw this.raise(FlowErrors.UnsupportedDeclareExportKind, this.state.startLoc, {
        unsupportedExportKind: label,
        suggestion: exportSuggestions[label]
      });
    }
    if (this.match(70) || this.match(64) || this.match(76) || this.isContextual(130))
      return node.declaration = this.flowParseDeclare(this.startNode()), node.default = !1, this.finishNode(node, "DeclareExportDeclaration");
    if (this.match(51) || this.match(2) || this.isContextual(128) || this.isContextual(129) || this.isContextual(130)) {
      let result = this.parseExport(node, null);
      return result.type === "ExportNamedDeclaration" ? (result.default = !1, delete result.exportKind, this.castNodeTo(result, "DeclareExportDeclaration")) : this.castNodeTo(result, "DeclareExportAllDeclaration");
    }
    throw this.unexpected();
  }
  flowParseDeclareModuleExports(node) {
    return this.next(), this.expectContextual(110), node.typeAnnotation = this.flowParseTypeAnnotation(), this.semicolon(), this.finishNode(node, "DeclareModuleExports");
  }
  flowParseDeclareTypeAlias(node) {
    this.next();
    let finished = this.flowParseTypeAlias(node);
    return this.castNodeTo(finished, "DeclareTypeAlias"), finished;
  }
  flowParseDeclareOpaqueType(node) {
    return this.next(), this.flowParseOpaqueType(node, !0);
  }
  flowParseDeclareInterface(node) {
    return this.next(), this.flowParseInterfaceish(node, !1), this.finishNode(node, "DeclareInterface");
  }
  flowParseInterfaceish(node, isClass) {
    if (node.id = this.flowParseRestrictedIdentifier(!isClass, !0), this.scope.declareName(node.id.name, isClass ? 17 : 8201, node.id.start), this.match(43) ? node.typeParameters = this.flowParseTypeParameterDeclaration() : node.typeParameters = null, node.extends = [], this.eat(77))
      do
        node.extends.push(this.flowParseInterfaceExtends());
      while (!isClass && this.eat(8));
    if (isClass) {
      let implemented = [], mixins = [];
      if (this.eatContextual(116))
        do
          mixins.push(this.flowParseInterfaceExtends());
        while (this.eat(8));
      if (this.eatContextual(112))
        do
          implemented.push(this.flowParseClassImplements());
        while (this.eat(8));
      node.implements = implemented, node.mixins = mixins;
    }
    node.body = this.flowParseObjectType({
      allowStatic: isClass,
      allowExact: !1,
      allowSpread: !1,
      allowProto: isClass,
      allowInexact: !1
    });
  }
  flowParseInterfaceExtends() {
    let node = this.startNode();
    return node.id = this.flowParseQualifiedTypeIdentifier(), this.match(43) ? node.typeParameters = this.flowParseTypeParameterInstantiation() : node.typeParameters = null, this.finishNode(node, "InterfaceExtends");
  }
  flowParseInterface(node) {
    return this.flowParseInterfaceish(node, !1), this.finishNode(node, "InterfaceDeclaration");
  }
  checkNotUnderscore(word) {
    word === "_" && this.raise(FlowErrors.UnexpectedReservedUnderscore, this.state.startLoc);
  }
  checkReservedType(word, startLoc, declaration) {
    reservedTypes.has(word) && this.raise(declaration ? FlowErrors.AssignReservedType : FlowErrors.UnexpectedReservedType, startLoc, {
      reservedType: word
    });
  }
  flowParseRestrictedIdentifierName(liberal, declaration) {
    return this.checkReservedType(this.state.value, this.state.startLoc, declaration), this.parseIdentifierName(liberal);
  }
  flowParseRestrictedIdentifier(liberal, declaration) {
    let node = this.startNode(), name2 = this.flowParseRestrictedIdentifierName(liberal, declaration);
    return this.createIdentifier(node, name2);
  }
  flowParseTypeAlias(node) {
    return node.id = this.flowParseRestrictedIdentifier(!1, !0), this.scope.declareName(node.id.name, 8201, node.id.start), this.match(43) ? node.typeParameters = this.flowParseTypeParameterDeclaration() : node.typeParameters = null, node.right = this.flowParseTypeInitialiser(25), this.semicolon(), this.finishNode(node, "TypeAlias");
  }
  flowParseOpaqueType(node, declare) {
    return this.expectContextual(129), node.id = this.flowParseRestrictedIdentifier(!0, !0), this.scope.declareName(node.id.name, 8201, node.id.start), this.match(43) ? node.typeParameters = this.flowParseTypeParameterDeclaration() : node.typeParameters = null, node.supertype = null, this.match(10) && (node.supertype = this.flowParseTypeInitialiser(10)), node.impltype = null, declare || (node.impltype = this.flowParseTypeInitialiser(25)), this.semicolon(), this.finishNode(node, declare ? "DeclareOpaqueType" : "OpaqueType");
  }
  flowParseTypeParameterBound() {
    if (this.match(10) || this.isContextual(77)) {
      let node = this.startNode();
      return this.next(), node.typeAnnotation = this.flowParseType(), this.finishNode(node, "TypeAnnotation");
    }
  }
  flowParseTypeParameter(requireDefault = !1) {
    let nodeStartLoc = this.state.startLoc, node = this.startNode(), variance = this.flowParseVariance();
    return node.name = this.flowParseRestrictedIdentifierName(), node.variance = variance, node.bound = this.flowParseTypeParameterBound(), this.match(25) ? (this.eat(25), node.default = this.flowParseType()) : requireDefault && this.raise(FlowErrors.MissingTypeParamDefault, nodeStartLoc), this.finishNode(node, "TypeParameter");
  }
  flowParseTypeParameterDeclaration() {
    let oldInType = this.state.inType, node = this.startNode();
    node.params = [], this.state.inType = !0, this.match(43) || this.match(141) ? this.next() : this.unexpected();
    let defaultRequired = !1;
    do {
      let typeParameter = this.flowParseTypeParameter(defaultRequired);
      node.params.push(typeParameter), typeParameter.default && (defaultRequired = !0), this.match(44) || this.expect(8);
    } while (!this.match(44));
    return this.expect(44), this.state.inType = oldInType, this.finishNode(node, "TypeParameterDeclaration");
  }
  flowInTopLevelContext(cb) {
    if (this.curContext() !== types.brace) {
      let oldContext = this.state.context;
      this.state.context = [oldContext[0]];
      try {
        return cb();
      } finally {
        this.state.context = oldContext;
      }
    } else
      return cb();
  }
  flowParseTypeParameterInstantiationInExpression() {
    if (this.reScan_lt() === 43)
      return this.flowParseTypeParameterInstantiation();
  }
  flowParseTypeParameterInstantiation() {
    let node = this.startNode(), oldInType = this.state.inType;
    return this.state.inType = !0, node.params = [], this.flowInTopLevelContext(() => {
      this.expect(43);
      let oldNoAnonFunctionType = this.state.noAnonFunctionType;
      for (this.state.noAnonFunctionType = !1; !this.match(44); )
        node.params.push(this.flowParseType()), this.match(44) || this.expect(8);
      this.state.noAnonFunctionType = oldNoAnonFunctionType;
    }), this.state.inType = oldInType, !this.state.inType && this.curContext() === types.brace && this.reScan_lt_gt(), this.expect(44), this.finishNode(node, "TypeParameterInstantiation");
  }
  flowParseTypeParameterInstantiationCallOrNew() {
    if (this.reScan_lt() !== 43) return null;
    let node = this.startNode(), oldInType = this.state.inType;
    for (node.params = [], this.state.inType = !0, this.expect(43); !this.match(44); )
      node.params.push(this.flowParseTypeOrImplicitInstantiation()), this.match(44) || this.expect(8);
    return this.expect(44), this.state.inType = oldInType, this.finishNode(node, "TypeParameterInstantiation");
  }
  flowParseInterfaceType() {
    let node = this.startNode();
    if (this.expectContextual(128), node.extends = [], this.eat(77))
      do
        node.extends.push(this.flowParseInterfaceExtends());
      while (this.eat(8));
    return node.body = this.flowParseObjectType({
      allowStatic: !1,
      allowExact: !1,
      allowSpread: !1,
      allowProto: !1,
      allowInexact: !1
    }), this.finishNode(node, "InterfaceTypeAnnotation");
  }
  flowParseObjectPropertyKey() {
    return this.match(134) || this.match(133) ? super.parseExprAtom() : this.parseIdentifier(!0);
  }
  flowParseObjectTypeIndexer(node, isStatic, variance) {
    return node.static = isStatic, this.lookahead().type === 10 ? (node.id = this.parseIdentifier(!0), node.key = this.flowParseTypeInitialiser()) : (node.id = null, node.key = this.flowParseType()), this.expect(1), node.value = this.flowParseTypeInitialiser(), node.variance = variance, this.finishNode(node, "ObjectTypeIndexer");
  }
  flowParseObjectTypeInternalSlot(node, isStatic) {
    return node.static = isStatic, node.id = this.parseIdentifier(!0), this.expect(1), this.expect(1), this.match(43) || this.match(6) ? (node.method = !0, node.optional = !1, node.value = this.flowParseObjectTypeMethodish(this.startNodeAtNode(node))) : (node.method = !1, this.eat(13) && (node.optional = !0), node.value = this.flowParseTypeInitialiser()), this.finishNode(node, "ObjectTypeInternalSlot");
  }
  flowParseObjectTypeMethodish(node) {
    for (node.params = [], node.rest = null, node.typeParameters = null, node.this = null, this.match(43) && (node.typeParameters = this.flowParseTypeParameterDeclaration()), this.expect(6), this.match(74) && (node.this = this.flowParseFunctionTypeParam(!0), node.this.name = null, this.match(7) || this.expect(8)); !this.match(7) && !this.match(17); )
      node.params.push(this.flowParseFunctionTypeParam(!1)), this.match(7) || this.expect(8);
    return this.eat(17) && (node.rest = this.flowParseFunctionTypeParam(!1)), this.expect(7), node.returnType = this.flowParseTypeInitialiser(), this.finishNode(node, "FunctionTypeAnnotation");
  }
  flowParseObjectTypeCallProperty(node, isStatic) {
    let valueNode = this.startNode();
    return node.static = isStatic, node.value = this.flowParseObjectTypeMethodish(valueNode), this.finishNode(node, "ObjectTypeCallProperty");
  }
  flowParseObjectType({
    allowStatic,
    allowExact,
    allowSpread,
    allowProto,
    allowInexact
  }) {
    let oldInType = this.state.inType;
    this.state.inType = !0;
    let nodeStart = this.startNode();
    nodeStart.callProperties = [], nodeStart.properties = [], nodeStart.indexers = [], nodeStart.internalSlots = [];
    let endDelim, exact, inexact = !1;
    for (allowExact && this.match(3) ? (this.expect(3), endDelim = 5, exact = !0) : (this.expect(2), endDelim = 4, exact = !1), nodeStart.exact = exact; !this.match(endDelim); ) {
      let isStatic = !1, protoStartLoc = null, inexactStartLoc = null, node = this.startNode();
      if (allowProto && this.isContextual(117)) {
        let lookahead = this.lookahead();
        lookahead.type !== 10 && lookahead.type !== 13 && (this.next(), protoStartLoc = this.state.startLoc, allowStatic = !1);
      }
      if (allowStatic && this.isContextual(103)) {
        let lookahead = this.lookahead();
        lookahead.type !== 10 && lookahead.type !== 13 && (this.next(), isStatic = !0);
      }
      let variance = this.flowParseVariance();
      if (this.eat(0))
        protoStartLoc != null && this.unexpected(protoStartLoc), this.eat(0) ? (variance && this.unexpected(variance.start), nodeStart.internalSlots.push(this.flowParseObjectTypeInternalSlot(node, isStatic))) : nodeStart.indexers.push(this.flowParseObjectTypeIndexer(node, isStatic, variance));
      else if (this.match(6) || this.match(43))
        protoStartLoc != null && this.unexpected(protoStartLoc), variance && this.unexpected(variance.start), nodeStart.callProperties.push(this.flowParseObjectTypeCallProperty(node, isStatic));
      else {
        let kind2 = "init";
        if (this.isContextual(96) || this.isContextual(101)) {
          let lookahead = this.lookahead();
          tokenIsLiteralPropertyName(lookahead.type) && (kind2 = this.state.value, this.next());
        }
        let propOrInexact = this.flowParseObjectTypeProperty(node, isStatic, protoStartLoc, variance, kind2, allowSpread, allowInexact ?? !exact);
        propOrInexact === null ? (inexact = !0, inexactStartLoc = this.state.lastTokStartLoc) : nodeStart.properties.push(propOrInexact);
      }
      this.flowObjectTypeSemicolon(), inexactStartLoc && !this.match(4) && !this.match(5) && this.raise(FlowErrors.UnexpectedExplicitInexactInObject, inexactStartLoc);
    }
    this.expect(endDelim), allowSpread && (nodeStart.inexact = inexact);
    let out = this.finishNode(nodeStart, "ObjectTypeAnnotation");
    return this.state.inType = oldInType, out;
  }
  flowParseObjectTypeProperty(node, isStatic, protoStartLoc, variance, kind2, allowSpread, allowInexact) {
    if (this.eat(17))
      return this.match(8) || this.match(9) || this.match(4) || this.match(5) ? (allowSpread ? allowInexact || this.raise(FlowErrors.InexactInsideExact, this.state.lastTokStartLoc) : this.raise(FlowErrors.InexactInsideNonObject, this.state.lastTokStartLoc), variance && this.raise(FlowErrors.InexactVariance, variance), null) : (allowSpread || this.raise(FlowErrors.UnexpectedSpreadType, this.state.lastTokStartLoc), protoStartLoc != null && this.unexpected(protoStartLoc), variance && this.raise(FlowErrors.SpreadVariance, variance), node.argument = this.flowParseType(), this.finishNode(node, "ObjectTypeSpreadProperty"));
    {
      node.key = this.flowParseObjectPropertyKey(), node.static = isStatic, node.proto = protoStartLoc != null, node.kind = kind2;
      let optional = !1;
      return this.match(43) || this.match(6) ? (node.method = !0, protoStartLoc != null && this.unexpected(protoStartLoc), variance && this.unexpected(variance.start), node.value = this.flowParseObjectTypeMethodish(this.startNodeAtNode(node)), kind2 === "get" || kind2 === "set" ? this.flowCheckGetterSetterParams(node) : !isStatic && !allowSpread && node.key.name === "constructor" && node.value.this && this.raise(FlowErrors.ThisParamBannedInConstructor, node.value.this)) : (kind2 !== "init" && this.unexpected(), node.method = !1, this.eat(13) && (optional = !0), node.value = this.flowParseTypeInitialiser(), node.variance = variance), node.optional = optional, this.finishNode(node, "ObjectTypeProperty");
    }
  }
  flowCheckGetterSetterParams(property) {
    let paramCount = property.kind === "get" ? 0 : 1, value = property.value, length = value.params.length + (value.rest ? 1 : 0);
    value.this && this.raise(property.kind === "get" ? FlowErrors.GetterMayNotHaveThisParam : FlowErrors.SetterMayNotHaveThisParam, value.this), length !== paramCount && this.raise(property.kind === "get" ? Errors.BadGetterArity : Errors.BadSetterArity, property), property.kind === "set" && value.rest && this.raise(Errors.BadSetterRestParameter, property);
  }
  flowObjectTypeSemicolon() {
    !this.eat(9) && !this.eat(8) && !this.match(4) && !this.match(5) && this.unexpected();
  }
  flowParseQualifiedTypeIdentifier(startLoc, id) {
    startLoc ??= this.state.startLoc;
    let node = id || this.flowParseRestrictedIdentifier(!0);
    for (; this.eat(12); ) {
      let node2 = this.startNodeAt(startLoc);
      node2.qualification = node, node2.id = this.flowParseRestrictedIdentifier(!0), node = this.finishNode(node2, "QualifiedTypeIdentifier");
    }
    return node;
  }
  flowParseGenericType(startLoc, id) {
    let node = this.startNodeAt(startLoc);
    return node.typeParameters = null, node.id = this.flowParseQualifiedTypeIdentifier(startLoc, id), this.match(43) && (node.typeParameters = this.flowParseTypeParameterInstantiation()), this.finishNode(node, "GenericTypeAnnotation");
  }
  flowParseTypeofType() {
    let node = this.startNode();
    return this.expect(83), node.argument = this.flowParsePrimaryType(), this.finishNode(node, "TypeofTypeAnnotation");
  }
  flowParseTupleType() {
    let node = this.startNode();
    for (node.types = [], this.expect(0); this.state.pos < this.length && !this.match(1) && (node.types.push(this.flowParseType()), !this.match(1)); )
      this.expect(8);
    return this.expect(1), this.finishNode(node, "TupleTypeAnnotation");
  }
  flowParseFunctionTypeParam(first) {
    let name2 = null, optional = !1, typeAnnotation, node = this.startNode(), lh = this.lookahead(), isThis = this.state.type === 74;
    return lh.type === 10 || lh.type === 13 ? (isThis && !first && this.raise(FlowErrors.ThisParamMustBeFirst, node), name2 = this.parseIdentifier(isThis), this.eat(13) && (optional = !0, isThis && this.raise(FlowErrors.ThisParamMayNotBeOptional, node)), typeAnnotation = this.flowParseTypeInitialiser()) : typeAnnotation = this.flowParseType(), node.name = name2, node.optional = optional, node.typeAnnotation = typeAnnotation, this.finishNode(node, "FunctionTypeParam");
  }
  reinterpretTypeAsFunctionTypeParam(type) {
    let node = this.startNodeAtNode(type);
    return node.name = null, node.optional = !1, node.typeAnnotation = type, this.finishNode(node, "FunctionTypeParam");
  }
  flowParseFunctionTypeParams(params = []) {
    let rest = null, _this = null;
    for (this.match(74) && (_this = this.flowParseFunctionTypeParam(!0), _this.name = null, this.match(7) || this.expect(8)); !this.match(7) && !this.match(17); )
      params.push(this.flowParseFunctionTypeParam(!1)), this.match(7) || this.expect(8);
    return this.eat(17) && (rest = this.flowParseFunctionTypeParam(!1)), {
      params,
      rest,
      _this
    };
  }
  flowIdentToTypeAnnotation(startLoc, node, id) {
    switch (id.name) {
      case "any":
        return this.finishNode(node, "AnyTypeAnnotation");
      case "bool":
      case "boolean":
        return this.finishNode(node, "BooleanTypeAnnotation");
      case "mixed":
        return this.finishNode(node, "MixedTypeAnnotation");
      case "empty":
        return this.finishNode(node, "EmptyTypeAnnotation");
      case "number":
        return this.finishNode(node, "NumberTypeAnnotation");
      case "string":
        return this.finishNode(node, "StringTypeAnnotation");
      case "symbol":
        return this.finishNode(node, "SymbolTypeAnnotation");
      default:
        return this.checkNotUnderscore(id.name), this.flowParseGenericType(startLoc, id);
    }
  }
  flowParsePrimaryType() {
    let startLoc = this.state.startLoc, node = this.startNode(), tmp, type, isGroupedType = !1, oldNoAnonFunctionType = this.state.noAnonFunctionType;
    switch (this.state.type) {
      case 2:
        return this.flowParseObjectType({
          allowStatic: !1,
          allowExact: !1,
          allowSpread: !0,
          allowProto: !1,
          allowInexact: !0
        });
      case 3:
        return this.flowParseObjectType({
          allowStatic: !1,
          allowExact: !0,
          allowSpread: !0,
          allowProto: !1,
          allowInexact: !1
        });
      case 0:
        return this.state.noAnonFunctionType = !1, type = this.flowParseTupleType(), this.state.noAnonFunctionType = oldNoAnonFunctionType, type;
      case 43: {
        let node2 = this.startNode();
        return node2.typeParameters = this.flowParseTypeParameterDeclaration(), this.expect(6), tmp = this.flowParseFunctionTypeParams(), node2.params = tmp.params, node2.rest = tmp.rest, node2.this = tmp._this, this.expect(7), this.expect(15), node2.returnType = this.flowParseType(), this.finishNode(node2, "FunctionTypeAnnotation");
      }
      case 6: {
        let node2 = this.startNode();
        if (this.next(), !this.match(7) && !this.match(17))
          if (tokenIsIdentifier(this.state.type) || this.match(74)) {
            let token = this.lookahead().type;
            isGroupedType = token !== 13 && token !== 10;
          } else
            isGroupedType = !0;
        if (isGroupedType) {
          if (this.state.noAnonFunctionType = !1, type = this.flowParseType(), this.state.noAnonFunctionType = oldNoAnonFunctionType, this.state.noAnonFunctionType || !(this.match(8) || this.match(7) && this.lookahead().type === 15))
            return this.expect(7), type;
          this.eat(8);
        }
        return type ? tmp = this.flowParseFunctionTypeParams([this.reinterpretTypeAsFunctionTypeParam(type)]) : tmp = this.flowParseFunctionTypeParams(), node2.params = tmp.params, node2.rest = tmp.rest, node2.this = tmp._this, this.expect(7), this.expect(15), node2.returnType = this.flowParseType(), node2.typeParameters = null, this.finishNode(node2, "FunctionTypeAnnotation");
      }
      case 133:
        return this.parseLiteral(this.state.value, "StringLiteralTypeAnnotation");
      case 81:
      case 82:
        return node.value = this.match(81), this.next(), this.finishNode(node, "BooleanLiteralTypeAnnotation");
      case 49:
        if (this.state.value === "-") {
          if (this.next(), this.match(134))
            return this.parseLiteralAtNode(-this.state.value, "NumberLiteralTypeAnnotation", node);
          if (this.match(135))
            return this.parseLiteralAtNode(-this.state.value, "BigIntLiteralTypeAnnotation", node);
          throw this.raise(FlowErrors.UnexpectedSubtractionOperand, this.state.startLoc);
        }
        throw this.unexpected();
      case 134:
        return this.parseLiteral(this.state.value, "NumberLiteralTypeAnnotation");
      case 135:
        return this.parseLiteral(this.state.value, "BigIntLiteralTypeAnnotation");
      case 84:
        return this.next(), this.finishNode(node, "VoidTypeAnnotation");
      case 80:
        return this.next(), this.finishNode(node, "NullLiteralTypeAnnotation");
      case 74:
        return this.next(), this.finishNode(node, "ThisTypeAnnotation");
      case 51:
        return this.next(), this.finishNode(node, "ExistsTypeAnnotation");
      case 83:
        return this.flowParseTypeofType();
      default:
        if (tokenIsKeyword(this.state.type)) {
          let label = tokenLabelName(this.state.type);
          return this.next(), super.createIdentifier(node, label);
        } else if (tokenIsIdentifier(this.state.type))
          return this.isContextual(128) ? this.flowParseInterfaceType() : this.flowIdentToTypeAnnotation(startLoc, node, this.parseIdentifier());
    }
    throw this.unexpected();
  }
  flowParsePostfixType() {
    let startLoc = this.state.startLoc, type = this.flowParsePrimaryType(), seenOptionalIndexedAccess = !1;
    for (; (this.match(0) || this.match(14)) && !this.canInsertSemicolon(); ) {
      let node = this.startNodeAt(startLoc), optional = this.eat(14);
      seenOptionalIndexedAccess = seenOptionalIndexedAccess || optional, this.expect(0), !optional && this.match(1) ? (node.elementType = type, this.next(), type = this.finishNode(node, "ArrayTypeAnnotation")) : (node.objectType = type, node.indexType = this.flowParseType(), this.expect(1), seenOptionalIndexedAccess ? (node.optional = optional, type = this.finishNode(node, "OptionalIndexedAccessType")) : type = this.finishNode(node, "IndexedAccessType"));
    }
    return type;
  }
  flowParsePrefixType() {
    let node = this.startNode();
    return this.eat(13) ? (node.typeAnnotation = this.flowParsePrefixType(), this.finishNode(node, "NullableTypeAnnotation")) : this.flowParsePostfixType();
  }
  flowParseAnonFunctionWithoutParens() {
    let param = this.flowParsePrefixType();
    if (!this.state.noAnonFunctionType && this.eat(15)) {
      let node = this.startNodeAtNode(param);
      return node.params = [this.reinterpretTypeAsFunctionTypeParam(param)], node.rest = null, node.this = null, node.returnType = this.flowParseType(), node.typeParameters = null, this.finishNode(node, "FunctionTypeAnnotation");
    }
    return param;
  }
  flowParseIntersectionType() {
    let node = this.startNode();
    this.eat(41);
    let type = this.flowParseAnonFunctionWithoutParens();
    for (node.types = [type]; this.eat(41); )
      node.types.push(this.flowParseAnonFunctionWithoutParens());
    return node.types.length === 1 ? type : this.finishNode(node, "IntersectionTypeAnnotation");
  }
  flowParseUnionType() {
    let node = this.startNode();
    this.eat(39);
    let type = this.flowParseIntersectionType();
    for (node.types = [type]; this.eat(39); )
      node.types.push(this.flowParseIntersectionType());
    return node.types.length === 1 ? type : this.finishNode(node, "UnionTypeAnnotation");
  }
  flowParseType() {
    let oldInType = this.state.inType;
    this.state.inType = !0;
    let type = this.flowParseUnionType();
    return this.state.inType = oldInType, type;
  }
  flowParseTypeOrImplicitInstantiation() {
    if (this.state.type === 131 && this.state.value === "_") {
      let startLoc = this.state.startLoc, node = this.parseIdentifier();
      return this.flowParseGenericType(startLoc, node);
    } else
      return this.flowParseType();
  }
  flowParseTypeAnnotation() {
    let node = this.startNode();
    return node.typeAnnotation = this.flowParseTypeInitialiser(), this.finishNode(node, "TypeAnnotation");
  }
  flowParseTypeAnnotatableIdentifier() {
    let node = this.startNode(), name2 = this.parseIdentifierName();
    return this.match(10) && (node.typeAnnotation = this.flowParseTypeAnnotation()), this.createIdentifier(node, name2);
  }
  typeCastToParameter(node) {
    return node.expression.typeAnnotation = node.typeAnnotation, this.resetEndLocationFromNode(node.expression, node.typeAnnotation), node.expression;
  }
  flowParseVariance() {
    let variance = null;
    return this.match(49) ? (variance = this.startNode(), this.state.value === "+" ? variance.kind = "plus" : variance.kind = "minus", this.next(), this.finishNode(variance, "Variance")) : variance;
  }
  parseFunctionBody(node, allowExpressionBody, isMethod = !1) {
    if (allowExpressionBody) {
      this.forwardNoArrowParamsConversionAt(node, () => super.parseFunctionBody(node, !0, isMethod));
      return;
    }
    super.parseFunctionBody(node, !1, isMethod);
  }
  parseFunctionBodyAndFinish(node, type, isMethod = !1) {
    if (this.match(10)) {
      let typeNode = this.startNode();
      type === "FunctionDeclaration" || type === "FunctionExpression" || type === "ArrowFunctionExpression" ? [typeNode.typeAnnotation, node.predicate] = this.flowParseTypeAndPredicateInitialiser(!0) : typeNode.typeAnnotation = this.flowParseTypeInitialiser(), node.returnType = typeNode.typeAnnotation ? this.finishNode(typeNode, "TypeAnnotation") : null;
    }
    return super.parseFunctionBodyAndFinish(node, type, isMethod);
  }
  parseStatementLike(flags) {
    if (this.state.strict && this.isContextual(128)) {
      let lookahead = this.lookahead();
      if (tokenIsKeywordOrIdentifier(lookahead.type)) {
        let node = this.startNode();
        return this.next(), this.flowParseInterface(node);
      }
    } else if (this.isContextual(125)) {
      let node = this.startNode();
      return this.next(), this.flowParseEnumDeclaration(node);
    }
    let stmt = super.parseStatementLike(flags);
    return this.flowPragma === void 0 && !this.isValidDirective(stmt) && (this.flowPragma = null), stmt;
  }
  parseExpressionStatement(node, expr, flags) {
    if (expr.type === "Identifier") {
      if (expr.name === "declare") {
        if (this.match(76) || tokenIsIdentifier(this.state.type) || this.match(64) || this.match(70) || this.match(78))
          return this.flowParseDeclare(node);
      } else if (tokenIsIdentifier(this.state.type)) {
        if (expr.name === "interface")
          return this.flowParseInterface(node);
        if (expr.name === "type")
          return this.flowParseTypeAlias(node);
        if (expr.name === "opaque")
          return this.flowParseOpaqueType(node, !1);
      }
    }
    return super.parseExpressionStatement(node, expr, flags);
  }
  shouldParseExportDeclaration() {
    let {
      type
    } = this.state;
    return type === 125 || tokenIsFlowInterfaceOrTypeOrOpaque(type) ? !this.state.containsEsc : super.shouldParseExportDeclaration();
  }
  isExportDefaultSpecifier() {
    let {
      type
    } = this.state;
    return type === 125 || tokenIsFlowInterfaceOrTypeOrOpaque(type) ? this.state.containsEsc : super.isExportDefaultSpecifier();
  }
  parseExportDefaultExpression() {
    if (this.isContextual(125)) {
      let node = this.startNode();
      return this.next(), this.flowParseEnumDeclaration(node);
    }
    return super.parseExportDefaultExpression();
  }
  parseConditional(expr, startLoc, refExpressionErrors) {
    if (!this.match(13)) return expr;
    if (refExpressionErrors != null) {
      let nextCh = this.lookaheadCharCode();
      if (nextCh === 44 || nextCh === 61 || nextCh === 58 || nextCh === 41)
        return this.setOptionalParametersError(refExpressionErrors), expr;
    }
    this.expect(13);
    let state = this.state.clone(), node = this.startNodeAt(startLoc), {
      consequent,
      failed
    } = this.tryParseConditionalConsequent(), result = this.getArrowLikeExpressions(consequent), valid = result[0], invalid = result[1];
    if (failed || invalid.length > 0) {
      if (invalid.length > 0) {
        this.state = state;
        for (let i = 0; i < invalid.length; i++)
          this.noArrowAt.add(this.offsetToSourcePos(invalid[i].start));
        ({
          consequent,
          failed
        } = this.tryParseConditionalConsequent()), [valid] = this.getArrowLikeExpressions(consequent);
      }
      failed && valid.length > 1 && this.raise(FlowErrors.AmbiguousConditionalArrow, state.startLoc), failed && valid.length === 1 && (this.state = state, this.noArrowAt.add(this.offsetToSourcePos(valid[0].start)), {
        consequent
      } = this.tryParseConditionalConsequent());
    }
    return this.getArrowLikeExpressions(consequent, !0), this.expect(10), node.test = expr, node.consequent = consequent, node.alternate = this.forwardNoArrowParamsConversionAt(node, () => this.parseMaybeAssign()), this.finishNode(node, "ConditionalExpression");
  }
  tryParseConditionalConsequent() {
    this.state.noArrowParamsConversionAt.push(this.state.start);
    let consequent = this.parseMaybeAssignAllowIn(), failed = !this.match(10);
    return this.state.noArrowParamsConversionAt.pop(), {
      consequent,
      failed
    };
  }
  getArrowLikeExpressions(node, disallowInvalid) {
    let stack = [node], arrows = [];
    for (; stack.length !== 0; ) {
      let node2 = stack.pop();
      node2.type === "ArrowFunctionExpression" ? (node2.typeParameters || !node2.returnType ? this.finishArrowValidation(node2) : arrows.push(node2), node2.body.type !== "BlockStatement" && stack.push(node2.body)) : node2.type === "ConditionalExpression" && (stack.push(node2.consequent), stack.push(node2.alternate));
    }
    return disallowInvalid ? (arrows.forEach((node2) => this.finishArrowValidation(node2)), [arrows, []]) : partition(arrows, (node2) => node2.params.every((param) => this.isAssignable(param, !0)));
  }
  finishArrowValidation(node) {
    this.toAssignableList(node.params, node.extra?.trailingCommaLoc, !1), this.scope.enter(518), super.checkParams(node, !1, !0), this.scope.exit();
  }
  forwardNoArrowParamsConversionAt(node, parse3) {
    let result;
    return this.state.noArrowParamsConversionAt.includes(this.offsetToSourcePos(node.start)) ? (this.state.noArrowParamsConversionAt.push(this.state.start), result = parse3(), this.state.noArrowParamsConversionAt.pop()) : result = parse3(), result;
  }
  parseParenItem(node, startLoc) {
    let newNode = super.parseParenItem(node, startLoc);
    if (this.eat(13) && (newNode.optional = !0, this.resetEndLocation(node)), this.match(10)) {
      let typeCastNode = this.startNodeAt(startLoc);
      return typeCastNode.expression = newNode, typeCastNode.typeAnnotation = this.flowParseTypeAnnotation(), this.finishNode(typeCastNode, "TypeCastExpression");
    }
    return newNode;
  }
  assertModuleNodeAllowed(node) {
    node.type === "ImportDeclaration" && (node.importKind === "type" || node.importKind === "typeof") || node.type === "ExportNamedDeclaration" && node.exportKind === "type" || node.type === "ExportAllDeclaration" && node.exportKind === "type" || super.assertModuleNodeAllowed(node);
  }
  parseExportDeclaration(node) {
    if (this.isContextual(129)) {
      node.exportKind = "type";
      let declarationNode = this.startNode();
      return this.next(), this.match(2) ? (node.specifiers = this.parseExportSpecifiers(!0), super.parseExportFrom(node), null) : this.flowParseTypeAlias(declarationNode);
    } else if (this.isContextual(130)) {
      node.exportKind = "type";
      let declarationNode = this.startNode();
      return this.next(), this.flowParseOpaqueType(declarationNode, !1);
    } else if (this.isContextual(128)) {
      node.exportKind = "type";
      let declarationNode = this.startNode();
      return this.next(), this.flowParseInterface(declarationNode);
    } else if (this.isContextual(125)) {
      node.exportKind = "value";
      let declarationNode = this.startNode();
      return this.next(), this.flowParseEnumDeclaration(declarationNode);
    } else
      return super.parseExportDeclaration(node);
  }
  eatExportStar(node) {
    return super.eatExportStar(node) ? !0 : this.isContextual(129) && this.lookahead().type === 51 ? (node.exportKind = "type", this.next(), this.next(), !0) : !1;
  }
  maybeParseExportNamespaceSpecifier(node) {
    let {
      startLoc
    } = this.state, hasNamespace = super.maybeParseExportNamespaceSpecifier(node);
    return hasNamespace && node.exportKind === "type" && this.unexpected(startLoc), hasNamespace;
  }
  maybeParseExportNamedSpecifiers(node) {
    if (!super.maybeParseExportNamedSpecifiers(node)) return !1;
    let specifier = node.specifiers[node.specifiers.length - 1];
    return node.exportKind === "type" && specifier?.type === "ExportNamespaceSpecifier" && this.unexpected(specifier.start), !0;
  }
  parseClassId(node, isStatement, optionalId) {
    if ((!isStatement || optionalId) && this.isContextual(112)) {
      node.id = null;
      return;
    }
    super.parseClassId(node, isStatement, optionalId), this.match(43) && (node.typeParameters = this.flowParseTypeParameterDeclaration());
  }
  parseClassMember(classBody, member2, state) {
    let {
      startLoc
    } = this.state;
    if (this.isContextual(124)) {
      if (super.parseClassMemberFromModifier(classBody, member2))
        return;
      member2.declare = !0;
    }
    super.parseClassMember(classBody, member2, state), member2.declare && (member2.type !== "ClassProperty" && member2.type !== "ClassPrivateProperty" && member2.type !== "PropertyDefinition" ? this.raise(FlowErrors.DeclareClassElement, startLoc) : member2.value && this.raise(FlowErrors.DeclareClassFieldInitializer, member2.value));
  }
  isIterator(word) {
    return word === "iterator" || word === "asyncIterator";
  }
  readIterator() {
    let word = super.readWord1(), fullWord = "@@" + word;
    (!this.isIterator(word) || !this.state.inType) && this.raise(Errors.InvalidIdentifier, this.state.curPosition(), {
      identifierName: fullWord
    }), this.finishToken(131, fullWord);
  }
  getTokenFromCode(code2) {
    let next = this.input.charCodeAt(this.state.pos + 1);
    code2 === 123 && next === 124 ? this.finishOp(3, 2) : this.state.inType && (code2 === 62 || code2 === 60) ? this.finishOp(code2 === 62 ? 44 : 43, 1) : this.state.inType && code2 === 63 ? next === 46 ? this.finishOp(14, 2) : this.finishOp(13, 1) : isIteratorStart(code2, next, this.input.charCodeAt(this.state.pos + 2)) ? (this.state.pos += 2, this.readIterator()) : super.getTokenFromCode(code2);
  }
  isAssignable(node, isBinding) {
    return isBinding && (node.extra?.parenthesized || node.type === "ParenthesizedExpression") ? !1 : node.type === "TypeCastExpression" ? this.isAssignable(node.expression, isBinding) : super.isAssignable(node, isBinding);
  }
  toAssignable(node, isLHS = !1) {
    !isLHS && node.type === "AssignmentExpression" && node.left.type === "TypeCastExpression" && (node.left = this.typeCastToParameter(node.left)), super.toAssignable(node, isLHS);
  }
  toAssignableListItem(exprList, index, isLHS) {
    let node = exprList[index];
    node.type === "TypeCastExpression" && (node.extra?.parenthesized && this.raiseOnce(Errors.InvalidParenthesizedAssignment, node), exprList[index] = this.typeCastToParameter(node)), super.toAssignableListItem(exprList, index, isLHS);
  }
  toReferencedList(exprList, isParenthesizedExpr) {
    for (let i = 0; i < exprList.length; i++) {
      let expr = exprList[i];
      if (expr?.type === "TypeCastExpression" && !expr.extra?.parenthesized && (exprList.length > 1 || !isParenthesizedExpr))
        this.raise(FlowErrors.TypeCastInPattern, expr.typeAnnotation);
      else if (expr?.type === "AssignmentExpression" && !expr.extra?.parenthesized) {
        let left = expr.left;
        left.type === "TypeCastExpression" && !left.extra?.parenthesized && this.raise(FlowErrors.TypeCastInPattern, left.typeAnnotation);
      }
    }
    return exprList;
  }
  parseArrayLike(close, refExpressionErrors) {
    let node = super.parseArrayLike(close, refExpressionErrors);
    return node.type === "ArrayExpression" && this.toReferencedList(node.elements), node;
  }
  isValidLVal(type, disallowCallExpression, isParenthesized, binding) {
    return type === "TypeCastExpression" || super.isValidLVal(type, disallowCallExpression, isParenthesized, binding);
  }
  checkLVal(expression, ancestor, binding = 64, checkClashes, strictModeChanged = !1, hasParenthesizedAncestor = !1, disallowCallExpression = !1) {
    if (ancestor.type === "UpdateExpression" || ancestor.type === "AssignmentExpression" && ancestor.operator !== "=") {
      let inner = unwrapParenthesizedExpression(expression);
      if (inner.type === "TypeCastExpression" && (inner !== expression || inner.extra?.parenthesized)) {
        this.raise(Errors.InvalidLhs, inner, {
          ancestor
        });
        return;
      }
    }
    super.checkLVal(expression, ancestor, binding, checkClashes, strictModeChanged, hasParenthesizedAncestor, disallowCallExpression);
  }
  parseClassProperty(node) {
    return this.match(10) && (node.typeAnnotation = this.flowParseTypeAnnotation()), super.parseClassProperty(node);
  }
  parseClassPrivateProperty(node) {
    return this.match(10) && (node.typeAnnotation = this.flowParseTypeAnnotation()), super.parseClassPrivateProperty(node);
  }
  isClassMethod() {
    return this.match(43) || super.isClassMethod();
  }
  isClassProperty() {
    return this.match(10) || super.isClassProperty();
  }
  isNonstaticConstructor(method) {
    return !this.match(10) && super.isNonstaticConstructor(method);
  }
  pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper) {
    if (method.variance && this.unexpected(method.variance.start), delete method.variance, this.match(43) && (method.typeParameters = this.flowParseTypeParameterDeclaration()), super.pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper), method.params && isConstructor) {
      let params = method.params;
      params.length > 0 && this.isThisParam(params[0]) && this.raise(FlowErrors.ThisParamBannedInConstructor, method);
    } else if (method.type === "MethodDefinition" && isConstructor && method.value.params) {
      let params = method.value.params;
      params.length > 0 && this.isThisParam(params[0]) && this.raise(FlowErrors.ThisParamBannedInConstructor, method);
    }
  }
  pushClassPrivateMethod(classBody, method, isGenerator, isAsync) {
    method.variance && this.unexpected(method.variance.start), delete method.variance, this.match(43) && (method.typeParameters = this.flowParseTypeParameterDeclaration()), super.pushClassPrivateMethod(classBody, method, isGenerator, isAsync);
  }
  flowParseClassImplements() {
    let node = this.startNode();
    return node.id = this.flowParseRestrictedIdentifier(!0), this.match(43) ? node.typeParameters = this.flowParseTypeParameterInstantiation() : node.typeParameters = null, this.finishNode(node, "ClassImplements");
  }
  parseClassSuper(node) {
    if (super.parseClassSuper(node), node.superClass && (this.match(43) || this.match(47)) && (node.superTypeArguments = this.flowParseTypeParameterInstantiationInExpression()), this.eatContextual(112)) {
      let implemented = node.implements = [];
      do
        implemented.push(this.flowParseClassImplements());
      while (this.eat(8));
    }
  }
  checkGetterSetterParams(method) {
    super.checkGetterSetterParams(method);
    let params = this.getObjectOrClassMethodParams(method);
    if (params.length > 0) {
      let param = params[0];
      this.isThisParam(param) && method.kind === "get" ? this.raise(FlowErrors.GetterMayNotHaveThisParam, param) : this.isThisParam(param) && this.raise(FlowErrors.SetterMayNotHaveThisParam, param);
    }
  }
  parsePropertyNamePrefixOperator(node) {
    node.variance = this.flowParseVariance();
  }
  parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors) {
    prop.variance && this.unexpected(prop.variance.start), delete prop.variance;
    let typeParameters;
    this.match(43) && !isAccessor && (typeParameters = this.flowParseTypeParameterDeclaration(), this.match(6) || this.unexpected());
    let result = super.parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors);
    return typeParameters && ((result.value || result).typeParameters = typeParameters), result;
  }
  parseFunctionParamType(param) {
    return this.eat(13) && (param.type !== "Identifier" && this.raise(FlowErrors.PatternIsOptional, param), this.isThisParam(param) && this.raise(FlowErrors.ThisParamMayNotBeOptional, param), param.optional = !0), this.match(10) ? param.typeAnnotation = this.flowParseTypeAnnotation() : this.isThisParam(param) && this.raise(FlowErrors.ThisParamAnnotationRequired, param), this.match(25) && this.isThisParam(param) && this.raise(FlowErrors.ThisParamNoDefault, param), this.resetEndLocation(param), param;
  }
  parseMaybeDefault(startLoc, left) {
    let node = super.parseMaybeDefault(startLoc, left);
    return node.type === "AssignmentPattern" && node.typeAnnotation && node.right.start < node.typeAnnotation.start && this.raise(FlowErrors.TypeBeforeInitializer, node.typeAnnotation), node;
  }
  parseImportSpecifierLocal(node, specifier, type) {
    specifier.local = hasTypeImportKind(node) ? this.flowParseRestrictedIdentifier(!0, !0) : this.parseIdentifier(), node.specifiers.push(this.finishImportSpecifier(specifier, type));
  }
  isPotentialImportPhase(isExport) {
    if (super.isPotentialImportPhase(isExport)) return !0;
    if (this.isContextual(129)) {
      if (!isExport) return !0;
      let ch = this.lookaheadCharCode();
      return ch === 123 || ch === 42;
    }
    return !isExport && this.isContextual(83);
  }
  applyImportPhase(node, isExport, phase, loc) {
    if (super.applyImportPhase(node, isExport, phase, loc), isExport) {
      if (!phase && this.match(61))
        return;
      node.exportKind = phase === "type" ? phase : "value";
    } else
      phase === "type" && this.match(51) && this.unexpected(), node.importKind = phase === "type" || phase === "typeof" ? phase : "value";
  }
  parseNamedOrFilteredImportSpecifiers(node) {
    super.parseNamedOrFilteredImportSpecifiers(node);
    let specifier = node.specifiers[node.specifiers.length - 1];
    hasTypeImportKind(node) && specifier?.type === "ImportNamespaceSpecifier" && this.unexpected(specifier.start);
  }
  parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly) {
    let firstIdent = specifier.imported, specifierTypeKind = null;
    if (firstIdent.type === "Identifier" && (firstIdent.name === "type" ? specifierTypeKind = "type" : firstIdent.name === "typeof" && (specifierTypeKind = "typeof")), this.isContextual(90) && !this.isLookaheadContextual("as")) {
      let as_ident = this.parseIdentifier(!0);
      specifierTypeKind !== null && !tokenIsKeywordOrIdentifier(this.state.type) ? (specifier.imported = as_ident, specifier.importKind = specifierTypeKind, specifier.local = this.cloneIdentifier(as_ident)) : (specifier.imported = firstIdent, specifier.importKind = null, specifier.local = this.parseIdentifier());
    } else
      specifierTypeKind !== null && tokenIsKeywordOrIdentifier(this.state.type) ? (specifier.imported = this.parseIdentifier(!0), specifier.importKind = specifierTypeKind) : (specifier.imported = firstIdent, specifier.importKind = null), this.eatContextual(90) ? specifier.local = this.parseIdentifier() : specifier.local = this.cloneIdentifier(specifier.imported);
    return this.finishNode(specifier, "ImportSpecifier");
  }
  checkImportSpecifier(specifier, isInTypeOnlyImport) {
    let specifierIsTypeImport = hasTypeImportKind(specifier), isTypeImport = isInTypeOnlyImport || specifierIsTypeImport;
    if (isTypeImport) {
      isInTypeOnlyImport && specifierIsTypeImport && this.raise(FlowErrors.ImportTypeShorthandOnlyInPureImport, specifier);
      let {
        local
      } = specifier;
      this.checkReservedType(local.name, local.start, !0);
    }
    super.checkImportSpecifier(specifier, isInTypeOnlyImport, 8201, !isTypeImport);
  }
  parseBindingAtom() {
    return this.state.type === 74 ? this.parseIdentifier(!0) : super.parseBindingAtom();
  }
  parseFunctionParams(node, isConstructor) {
    let kind2 = node.kind;
    kind2 !== "get" && kind2 !== "set" && this.match(43) && (node.typeParameters = this.flowParseTypeParameterDeclaration()), super.parseFunctionParams(node, isConstructor);
  }
  parseVarId(decl, kind2) {
    super.parseVarId(decl, kind2), this.match(10) && (decl.id.typeAnnotation = this.flowParseTypeAnnotation(), this.resetEndLocation(decl.id));
  }
  parseAsyncArrowFromCallExpression(node, call2) {
    if (this.match(10)) {
      let oldNoAnonFunctionType = this.state.noAnonFunctionType;
      this.state.noAnonFunctionType = !0, node.returnType = this.flowParseTypeAnnotation(), this.state.noAnonFunctionType = oldNoAnonFunctionType;
    }
    return super.parseAsyncArrowFromCallExpression(node, call2);
  }
  parseAsyncArrowHead(startLoc) {
    return this.match(10) ? this.startNodeAt(startLoc) : super.parseAsyncArrowHead(startLoc);
  }
  parseMaybeAssign(refExpressionErrors, isParenItem) {
    let state = null, jsx2;
    if (this.hasPlugin("jsx") && (this.match(141) || this.match(43))) {
      if (state = this.state.clone(), jsx2 = this.tryParse(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), state), !jsx2.error) return jsx2.node;
      let {
        context
      } = this.state, currentContext = context[context.length - 1];
      (currentContext === types.j_oTag || currentContext === types.j_expr) && context.pop();
    }
    if (jsx2?.error || this.match(43)) {
      state = state || this.state.clone();
      let typeParameters, arrow = this.tryParse((abort) => {
        typeParameters = this.flowParseTypeParameterDeclaration();
        let arrowExpression2 = this.forwardNoArrowParamsConversionAt(typeParameters, () => {
          let result = super.parseMaybeAssign(refExpressionErrors, isParenItem);
          return this.resetStartLocationFromNode(result, typeParameters), result;
        });
        arrowExpression2.extra?.parenthesized && abort();
        let expr = this.maybeUnwrapTypeCastExpression(arrowExpression2);
        return expr.type !== "ArrowFunctionExpression" && abort(), expr.typeParameters = typeParameters, this.resetStartLocationFromNode(expr, typeParameters), arrowExpression2;
      }, state), arrowExpression = null;
      if (arrow.node && this.maybeUnwrapTypeCastExpression(arrow.node).type === "ArrowFunctionExpression") {
        if (!arrow.error && !arrow.aborted)
          return arrow.node.async && this.raise(FlowErrors.UnexpectedTypeParameterBeforeAsyncArrowFunction, typeParameters), arrow.node;
        arrowExpression = arrow.node;
      }
      if (jsx2?.node)
        return this.state = jsx2.failState, jsx2.node;
      if (arrowExpression)
        return this.state = arrow.failState, arrowExpression;
      throw jsx2?.thrown ? jsx2.error : arrow.thrown ? arrow.error : this.raise(FlowErrors.UnexpectedTokenAfterTypeParameter, typeParameters);
    }
    return super.parseMaybeAssign(refExpressionErrors, isParenItem);
  }
  parseArrow(node) {
    if (this.match(10)) {
      let result = this.tryParse(() => {
        let oldNoAnonFunctionType = this.state.noAnonFunctionType;
        this.state.noAnonFunctionType = !0;
        let typeNode = this.startNode();
        return [typeNode.typeAnnotation, node.predicate] = this.flowParseTypeAndPredicateInitialiser(!0), this.state.noAnonFunctionType = oldNoAnonFunctionType, this.canInsertSemicolon() && this.unexpected(), this.match(15) || this.unexpected(), typeNode;
      });
      if (result.thrown) return null;
      result.error && (this.state = result.failState), node.returnType = result.node.typeAnnotation ? this.finishNode(result.node, "TypeAnnotation") : null;
    }
    return super.parseArrow(node);
  }
  shouldParseArrow(params) {
    return this.match(10) || super.shouldParseArrow(params);
  }
  setArrowFunctionParameters(node, params, trailingCommaLoc) {
    this.state.noArrowParamsConversionAt.includes(this.offsetToSourcePos(node.start)) ? node.params = params : super.setArrowFunctionParameters(node, params, trailingCommaLoc);
  }
  checkParams(node, allowDuplicates, isArrowFunction, strictModeChanged = !0) {
    if (!(isArrowFunction && this.state.noArrowParamsConversionAt.includes(this.offsetToSourcePos(node.start)))) {
      for (let i = 0; i < node.params.length; i++)
        this.isThisParam(node.params[i]) && i > 0 && this.raise(FlowErrors.ThisParamMustBeFirst, node.params[i]);
      super.checkParams(node, allowDuplicates, isArrowFunction, strictModeChanged);
    }
  }
  parseParenAndDistinguishExpression(canStartArrow) {
    return super.parseParenAndDistinguishExpression(canStartArrow && !this.noArrowAt.has(this.state.start));
  }
  parseSubscripts(base, startLoc, noCalls) {
    if (base.type === "Identifier" && base.name === "async" && this.noArrowAt.has(this.offsetToSourcePos(startLoc.index))) {
      this.next();
      let node = this.startNodeAt(startLoc);
      node.callee = base, node.arguments = super.parseCallExpressionArguments(), base = this.finishNode(node, "CallExpression");
    } else if (this.match(43) && this.atPossibleAsyncArrow(base)) {
      let state = this.state.clone(), arrow = this.tryParse((abort) => this.parseAsyncArrowWithTypeParameters(startLoc) || abort(), state);
      if (!arrow.error && !arrow.aborted) return arrow.node;
      let result = this.tryParse(() => super.parseSubscripts(base, startLoc, noCalls), state);
      if (result.node && !result.error) return result.node;
      if (arrow.node)
        return this.state = arrow.failState, arrow.node;
      if (result.node)
        return this.state = result.failState, result.node;
      throw arrow.error || result.error;
    }
    return super.parseSubscripts(base, startLoc, noCalls);
  }
  parseSubscript(base, startLoc, noCalls, subscriptState) {
    if (this.match(14) && this.isLookaheadToken_lt()) {
      if (subscriptState.optionalChainMember = !0, noCalls)
        return subscriptState.stop = !0, base;
      this.next();
      let node = this.startNodeAt(startLoc);
      return node.callee = base, node.typeArguments = this.flowParseTypeParameterInstantiationInExpression(), this.expect(6), node.arguments = this.parseCallExpressionArguments(), this.toReferencedList(node.arguments), node.optional = !0, this.finishCallExpression(node, !0);
    } else if (!noCalls && this.shouldParseTypes() && (this.match(43) || this.match(47))) {
      let node = this.startNodeAt(startLoc);
      node.callee = base;
      let result = this.tryParse(() => (node.typeArguments = this.flowParseTypeParameterInstantiationCallOrNew(), this.expect(6), node.arguments = super.parseCallExpressionArguments(), subscriptState.optionalChainMember && (node.optional = !1), this.finishCallExpression(node, subscriptState.optionalChainMember)));
      if (result.node)
        return result.error && (this.state = result.failState), this.toReferencedList(result.node.arguments), result.node;
    }
    return super.parseSubscript(base, startLoc, noCalls, subscriptState);
  }
  parseNewCallee(node) {
    super.parseNewCallee(node);
    let targs = null;
    this.shouldParseTypes() && this.match(43) && (targs = this.tryParse(() => this.flowParseTypeParameterInstantiationCallOrNew()).node), node.typeArguments = targs;
  }
  parseAsyncArrowWithTypeParameters(startLoc) {
    let node = this.startNodeAt(startLoc);
    if (this.parseFunctionParams(node, !1), !!this.parseArrow(node))
      return super.parseArrowExpression(node, void 0, !0);
  }
  readToken_mult_modulo(code2) {
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (code2 === 42 && next === 47 && this.state.hasFlowComment) {
      this.state.hasFlowComment = !1, this.state.pos += 2, this.nextToken();
      return;
    }
    super.readToken_mult_modulo(code2);
  }
  readToken_pipe_amp(code2) {
    let next = this.input.charCodeAt(this.state.pos + 1);
    if (code2 === 124 && next === 125) {
      this.finishOp(5, 2);
      return;
    }
    super.readToken_pipe_amp(code2);
  }
  parseTopLevel(file, program) {
    let fileNode = super.parseTopLevel(file, program);
    return this.state.hasFlowComment && this.raise(FlowErrors.UnterminatedFlowComment, this.state.curPosition()), fileNode;
  }
  skipBlockComment() {
    if (this.hasPlugin("flowComments") && this.skipFlowComment()) {
      if (this.state.hasFlowComment)
        throw this.raise(FlowErrors.NestedFlowComment, this.state.startLoc);
      this.hasFlowCommentCompletion();
      let commentSkip = this.skipFlowComment();
      commentSkip && (this.state.pos += commentSkip, this.state.hasFlowComment = !0);
      return;
    }
    return super.skipBlockComment(this.state.hasFlowComment ? "*-/" : "*/");
  }
  skipFlowComment() {
    let {
      pos
    } = this.state, shiftToFirstNonWhiteSpace = 2;
    for (; [32, 9].includes(this.input.charCodeAt(pos + shiftToFirstNonWhiteSpace)); )
      shiftToFirstNonWhiteSpace++;
    let ch2 = this.input.charCodeAt(shiftToFirstNonWhiteSpace + pos), ch3 = this.input.charCodeAt(shiftToFirstNonWhiteSpace + pos + 1);
    return ch2 === 58 && ch3 === 58 ? shiftToFirstNonWhiteSpace + 2 : this.input.slice(shiftToFirstNonWhiteSpace + pos, shiftToFirstNonWhiteSpace + pos + 12) === "flow-include" ? shiftToFirstNonWhiteSpace + 12 : ch2 === 58 && ch3 !== 58 ? shiftToFirstNonWhiteSpace : !1;
  }
  hasFlowCommentCompletion() {
    if (this.input.indexOf("*/", this.state.pos) === -1)
      throw this.raise(Errors.UnterminatedComment, this.state.curPosition());
  }
  flowEnumErrorBooleanMemberNotInitialized(loc, names) {
    this.raise(FlowErrors.EnumBooleanMemberNotInitialized, loc, names);
  }
  flowEnumErrorInvalidMemberInitializer(loc, enumContext) {
    return this.raise(enumContext.explicitType ? enumContext.explicitType === "symbol" ? FlowErrors.EnumInvalidMemberInitializerSymbolType : FlowErrors.EnumInvalidMemberInitializerPrimaryType : FlowErrors.EnumInvalidMemberInitializerUnknownType, loc, enumContext);
  }
  flowEnumErrorNumberMemberNotInitialized(loc, details) {
    this.raise(FlowErrors.EnumNumberMemberNotInitialized, loc, details);
  }
  flowEnumErrorStringMemberInconsistentlyInitialized(node, details) {
    this.raise(FlowErrors.EnumStringMemberInconsistentlyInitialized, node, details);
  }
  flowEnumMemberInit() {
    let startLoc = this.state.startLoc, endOfInit = () => this.match(8) || this.match(4);
    switch (this.state.type) {
      case 134: {
        let literal = this.parseNumericLiteral(this.state.value);
        if (endOfInit())
          return {
            type: "number",
            loc: literal.start,
            value: literal
          };
        break;
      }
      case 133: {
        let literal = this.parseStringLiteral(this.state.value);
        if (endOfInit())
          return {
            type: "string",
            loc: literal.start,
            value: literal
          };
        break;
      }
      case 81:
      case 82: {
        let literal = this.parseBooleanLiteral(this.match(81));
        if (endOfInit())
          return {
            type: "boolean",
            loc: literal.start,
            value: literal
          };
      }
    }
    return {
      type: "invalid",
      loc: startLoc
    };
  }
  flowEnumMemberRaw() {
    let loc = this.state.startLoc, id = this.parseIdentifier(!0), init = this.eat(25) ? this.flowEnumMemberInit() : {
      type: "none",
      loc
    };
    return {
      id,
      init
    };
  }
  flowEnumCheckExplicitTypeMismatch(loc, context, expectedType) {
    let {
      explicitType
    } = context;
    explicitType !== null && explicitType !== expectedType && this.flowEnumErrorInvalidMemberInitializer(loc, context);
  }
  flowEnumMembers({
    enumName,
    explicitType
  }) {
    let seenNames = /* @__PURE__ */ new Set(), members = {
      booleanMembers: [],
      numberMembers: [],
      stringMembers: [],
      defaultedMembers: []
    }, hasUnknownMembers = !1;
    for (; !this.match(4); ) {
      if (this.eat(17)) {
        hasUnknownMembers = !0;
        break;
      }
      let memberNode = this.startNode(), {
        id,
        init
      } = this.flowEnumMemberRaw(), memberName = id.name;
      if (memberName === "")
        continue;
      /^[a-z]/.test(memberName) && this.raise(FlowErrors.EnumInvalidMemberName, id, {
        memberName,
        suggestion: memberName[0].toUpperCase() + memberName.slice(1),
        enumName
      }), seenNames.has(memberName) && this.raise(FlowErrors.EnumDuplicateMemberName, id, {
        memberName,
        enumName
      }), seenNames.add(memberName);
      let context = {
        enumName,
        explicitType,
        memberName
      };
      switch (memberNode.id = id, init.type) {
        case "boolean": {
          this.flowEnumCheckExplicitTypeMismatch(init.loc, context, "boolean"), memberNode.init = init.value, members.booleanMembers.push(this.finishNode(memberNode, "EnumBooleanMember"));
          break;
        }
        case "number": {
          this.flowEnumCheckExplicitTypeMismatch(init.loc, context, "number"), memberNode.init = init.value, members.numberMembers.push(this.finishNode(memberNode, "EnumNumberMember"));
          break;
        }
        case "string": {
          this.flowEnumCheckExplicitTypeMismatch(init.loc, context, "string"), memberNode.init = init.value, members.stringMembers.push(this.finishNode(memberNode, "EnumStringMember"));
          break;
        }
        case "invalid":
          throw this.flowEnumErrorInvalidMemberInitializer(init.loc, context);
        case "none":
          switch (explicitType) {
            case "boolean":
              this.flowEnumErrorBooleanMemberNotInitialized(init.loc, context);
              break;
            case "number":
              this.flowEnumErrorNumberMemberNotInitialized(init.loc, context);
              break;
            default:
              members.defaultedMembers.push(this.finishNode(memberNode, "EnumDefaultedMember"));
          }
      }
      this.match(4) || this.expect(8);
    }
    return {
      members,
      hasUnknownMembers
    };
  }
  flowEnumStringMembers(initializedMembers, defaultedMembers, {
    enumName
  }) {
    if (initializedMembers.length === 0)
      return defaultedMembers;
    if (defaultedMembers.length === 0)
      return initializedMembers;
    if (defaultedMembers.length > initializedMembers.length) {
      for (let member2 of initializedMembers)
        this.flowEnumErrorStringMemberInconsistentlyInitialized(member2, {
          enumName
        });
      return defaultedMembers;
    } else {
      for (let member2 of defaultedMembers)
        this.flowEnumErrorStringMemberInconsistentlyInitialized(member2, {
          enumName
        });
      return initializedMembers;
    }
  }
  flowEnumParseExplicitType({
    enumName
  }) {
    if (!this.eatContextual(99)) return null;
    if (!tokenIsIdentifier(this.state.type))
      throw this.raise(FlowErrors.EnumInvalidExplicitTypeUnknownSupplied, this.state.startLoc, {
        enumName
      });
    let {
      value
    } = this.state;
    return this.next(), value !== "boolean" && value !== "number" && value !== "string" && value !== "symbol" && this.raise(FlowErrors.EnumInvalidExplicitType, this.state.startLoc, {
      enumName,
      invalidEnumType: value
    }), value;
  }
  flowEnumBody(node, id) {
    let enumName = id.name, nameLoc = id.start, explicitType = this.flowEnumParseExplicitType({
      enumName
    });
    this.expect(2);
    let {
      members,
      hasUnknownMembers
    } = this.flowEnumMembers({
      enumName,
      explicitType
    });
    switch (node.hasUnknownMembers = hasUnknownMembers, explicitType) {
      case "boolean":
        return node.explicitType = !0, node.members = members.booleanMembers, this.expect(4), this.finishNode(node, "EnumBooleanBody");
      case "number":
        return node.explicitType = !0, node.members = members.numberMembers, this.expect(4), this.finishNode(node, "EnumNumberBody");
      case "string":
        return node.explicitType = !0, node.members = this.flowEnumStringMembers(members.stringMembers, members.defaultedMembers, {
          enumName
        }), this.expect(4), this.finishNode(node, "EnumStringBody");
      case "symbol":
        return node.members = members.defaultedMembers, this.expect(4), this.finishNode(node, "EnumSymbolBody");
      default: {
        let empty = () => (node.members = [], this.expect(4), this.finishNode(node, "EnumStringBody"));
        node.explicitType = !1;
        let boolsLen = members.booleanMembers.length, numsLen = members.numberMembers.length, strsLen = members.stringMembers.length, defaultedLen = members.defaultedMembers.length;
        if (!boolsLen && !numsLen && !strsLen && !defaultedLen)
          return empty();
        if (!boolsLen && !numsLen)
          return node.members = this.flowEnumStringMembers(members.stringMembers, members.defaultedMembers, {
            enumName
          }), this.expect(4), this.finishNode(node, "EnumStringBody");
        if (!numsLen && !strsLen && boolsLen >= defaultedLen) {
          for (let member2 of members.defaultedMembers)
            this.flowEnumErrorBooleanMemberNotInitialized(member2.start, {
              enumName,
              memberName: member2.id.name
            });
          return node.members = members.booleanMembers, this.expect(4), this.finishNode(node, "EnumBooleanBody");
        } else if (!boolsLen && !strsLen && numsLen >= defaultedLen) {
          for (let member2 of members.defaultedMembers)
            this.flowEnumErrorNumberMemberNotInitialized(member2.start, {
              enumName,
              memberName: member2.id.name
            });
          return node.members = members.numberMembers, this.expect(4), this.finishNode(node, "EnumNumberBody");
        } else
          return this.raise(FlowErrors.EnumInconsistentMemberValues, nameLoc, {
            enumName
          }), empty();
      }
    }
  }
  flowParseEnumDeclaration(node) {
    let id = this.parseIdentifier();
    return node.id = id, node.body = this.flowEnumBody(this.startNode(), id), this.finishNode(node, "EnumDeclaration");
  }
  jsxParseOpeningElementAfterName(node) {
    return this.shouldParseTypes() && (this.match(43) || this.match(47)) && (node.typeArguments = this.flowParseTypeParameterInstantiationInExpression()), super.jsxParseOpeningElementAfterName(node);
  }
  isLookaheadToken_lt() {
    let next = this.nextTokenStart();
    if (this.input.charCodeAt(next) === 60) {
      let afterNext = this.input.charCodeAt(next + 1);
      return afterNext !== 60 && afterNext !== 61;
    }
    return !1;
  }
  reScan_lt_gt() {
    let {
      type
    } = this.state;
    type === 43 ? (this.state.pos -= 1, this.readToken_lt()) : type === 44 && (this.state.pos -= 1, this.readToken_gt());
  }
  reScan_lt() {
    let {
      type
    } = this.state;
    return type === 47 ? (this.state.pos -= 2, this.finishOp(43, 1), 43) : type;
  }
  maybeUnwrapTypeCastExpression(node) {
    return node.type === "TypeCastExpression" ? node.expression : node;
  }
}, entities = {
  __proto__: null,
  quot: '"',
  amp: "&",
  apos: "'",
  lt: "<",
  gt: ">",
  nbsp: "\xA0",
  iexcl: "\xA1",
  cent: "\xA2",
  pound: "\xA3",
  curren: "\xA4",
  yen: "\xA5",
  brvbar: "\xA6",
  sect: "\xA7",
  uml: "\xA8",
  copy: "\xA9",
  ordf: "\xAA",
  laquo: "\xAB",
  not: "\xAC",
  shy: "\xAD",
  reg: "\xAE",
  macr: "\xAF",
  deg: "\xB0",
  plusmn: "\xB1",
  sup2: "\xB2",
  sup3: "\xB3",
  acute: "\xB4",
  micro: "\xB5",
  para: "\xB6",
  middot: "\xB7",
  cedil: "\xB8",
  sup1: "\xB9",
  ordm: "\xBA",
  raquo: "\xBB",
  frac14: "\xBC",
  frac12: "\xBD",
  frac34: "\xBE",
  iquest: "\xBF",
  Agrave: "\xC0",
  Aacute: "\xC1",
  Acirc: "\xC2",
  Atilde: "\xC3",
  Auml: "\xC4",
  Aring: "\xC5",
  AElig: "\xC6",
  Ccedil: "\xC7",
  Egrave: "\xC8",
  Eacute: "\xC9",
  Ecirc: "\xCA",
  Euml: "\xCB",
  Igrave: "\xCC",
  Iacute: "\xCD",
  Icirc: "\xCE",
  Iuml: "\xCF",
  ETH: "\xD0",
  Ntilde: "\xD1",
  Ograve: "\xD2",
  Oacute: "\xD3",
  Ocirc: "\xD4",
  Otilde: "\xD5",
  Ouml: "\xD6",
  times: "\xD7",
  Oslash: "\xD8",
  Ugrave: "\xD9",
  Uacute: "\xDA",
  Ucirc: "\xDB",
  Uuml: "\xDC",
  Yacute: "\xDD",
  THORN: "\xDE",
  szlig: "\xDF",
  agrave: "\xE0",
  aacute: "\xE1",
  acirc: "\xE2",
  atilde: "\xE3",
  auml: "\xE4",
  aring: "\xE5",
  aelig: "\xE6",
  ccedil: "\xE7",
  egrave: "\xE8",
  eacute: "\xE9",
  ecirc: "\xEA",
  euml: "\xEB",
  igrave: "\xEC",
  iacute: "\xED",
  icirc: "\xEE",
  iuml: "\xEF",
  eth: "\xF0",
  ntilde: "\xF1",
  ograve: "\xF2",
  oacute: "\xF3",
  ocirc: "\xF4",
  otilde: "\xF5",
  ouml: "\xF6",
  divide: "\xF7",
  oslash: "\xF8",
  ugrave: "\xF9",
  uacute: "\xFA",
  ucirc: "\xFB",
  uuml: "\xFC",
  yacute: "\xFD",
  thorn: "\xFE",
  yuml: "\xFF",
  OElig: "\u0152",
  oelig: "\u0153",
  Scaron: "\u0160",
  scaron: "\u0161",
  Yuml: "\u0178",
  fnof: "\u0192",
  circ: "\u02C6",
  tilde: "\u02DC",
  Alpha: "\u0391",
  Beta: "\u0392",
  Gamma: "\u0393",
  Delta: "\u0394",
  Epsilon: "\u0395",
  Zeta: "\u0396",
  Eta: "\u0397",
  Theta: "\u0398",
  Iota: "\u0399",
  Kappa: "\u039A",
  Lambda: "\u039B",
  Mu: "\u039C",
  Nu: "\u039D",
  Xi: "\u039E",
  Omicron: "\u039F",
  Pi: "\u03A0",
  Rho: "\u03A1",
  Sigma: "\u03A3",
  Tau: "\u03A4",
  Upsilon: "\u03A5",
  Phi: "\u03A6",
  Chi: "\u03A7",
  Psi: "\u03A8",
  Omega: "\u03A9",
  alpha: "\u03B1",
  beta: "\u03B2",
  gamma: "\u03B3",
  delta: "\u03B4",
  epsilon: "\u03B5",
  zeta: "\u03B6",
  eta: "\u03B7",
  theta: "\u03B8",
  iota: "\u03B9",
  kappa: "\u03BA",
  lambda: "\u03BB",
  mu: "\u03BC",
  nu: "\u03BD",
  xi: "\u03BE",
  omicron: "\u03BF",
  pi: "\u03C0",
  rho: "\u03C1",
  sigmaf: "\u03C2",
  sigma: "\u03C3",
  tau: "\u03C4",
  upsilon: "\u03C5",
  phi: "\u03C6",
  chi: "\u03C7",
  psi: "\u03C8",
  omega: "\u03C9",
  thetasym: "\u03D1",
  upsih: "\u03D2",
  piv: "\u03D6",
  ensp: "\u2002",
  emsp: "\u2003",
  thinsp: "\u2009",
  zwnj: "\u200C",
  zwj: "\u200D",
  lrm: "\u200E",
  rlm: "\u200F",
  ndash: "\u2013",
  mdash: "\u2014",
  lsquo: "\u2018",
  rsquo: "\u2019",
  sbquo: "\u201A",
  ldquo: "\u201C",
  rdquo: "\u201D",
  bdquo: "\u201E",
  dagger: "\u2020",
  Dagger: "\u2021",
  bull: "\u2022",
  hellip: "\u2026",
  permil: "\u2030",
  prime: "\u2032",
  Prime: "\u2033",
  lsaquo: "\u2039",
  rsaquo: "\u203A",
  oline: "\u203E",
  frasl: "\u2044",
  euro: "\u20AC",
  image: "\u2111",
  weierp: "\u2118",
  real: "\u211C",
  trade: "\u2122",
  alefsym: "\u2135",
  larr: "\u2190",
  uarr: "\u2191",
  rarr: "\u2192",
  darr: "\u2193",
  harr: "\u2194",
  crarr: "\u21B5",
  lArr: "\u21D0",
  uArr: "\u21D1",
  rArr: "\u21D2",
  dArr: "\u21D3",
  hArr: "\u21D4",
  forall: "\u2200",
  part: "\u2202",
  exist: "\u2203",
  empty: "\u2205",
  nabla: "\u2207",
  isin: "\u2208",
  notin: "\u2209",
  ni: "\u220B",
  prod: "\u220F",
  sum: "\u2211",
  minus: "\u2212",
  lowast: "\u2217",
  radic: "\u221A",
  prop: "\u221D",
  infin: "\u221E",
  ang: "\u2220",
  and: "\u2227",
  or: "\u2228",
  cap: "\u2229",
  cup: "\u222A",
  int: "\u222B",
  there4: "\u2234",
  sim: "\u223C",
  cong: "\u2245",
  asymp: "\u2248",
  ne: "\u2260",
  equiv: "\u2261",
  le: "\u2264",
  ge: "\u2265",
  sub: "\u2282",
  sup: "\u2283",
  nsub: "\u2284",
  sube: "\u2286",
  supe: "\u2287",
  oplus: "\u2295",
  otimes: "\u2297",
  perp: "\u22A5",
  sdot: "\u22C5",
  lceil: "\u2308",
  rceil: "\u2309",
  lfloor: "\u230A",
  rfloor: "\u230B",
  lang: "\u2329",
  rang: "\u232A",
  loz: "\u25CA",
  spades: "\u2660",
  clubs: "\u2663",
  hearts: "\u2665",
  diams: "\u2666"
}, JsxErrorTemplates = {
  AttributeIsEmpty: "JSX attributes must only be assigned a non-empty expression.",
  MissingClosingTagElement: ({
    openingTagName
  }) => `Expected corresponding JSX closing tag for <${openingTagName}>.`,
  MissingClosingTagFragment: "Expected corresponding JSX closing tag for <>.",
  UnexpectedSequenceExpression: "Sequence expressions cannot be directly nested inside JSX. Did you mean to wrap it in parentheses (...)?",
  UnexpectedToken: ({
    unexpected,
    HTMLEntity
  }) => `Unexpected token \`${unexpected}\`. Did you mean \`${HTMLEntity}\` or \`{'${unexpected}'}\`?`,
  UnsupportedJsxValue: "JSX value should be either an expression or a quoted JSX text.",
  UnterminatedJsxContent: "Unterminated JSX contents.",
  UnwrappedAdjacentJSXElements: "Adjacent JSX elements must be wrapped in an enclosing tag. Did you want a JSX fragment <>...</>?"
}, JsxErrors = ParseErrorEnum`jsx`(JsxErrorTemplates);
function isFragment(object) {
  return object ? object.type === "JSXOpeningFragment" || object.type === "JSXClosingFragment" : !1;
}
function getQualifiedJSXName(object) {
  if (object.type === "JSXIdentifier")
    return object.name;
  if (object.type === "JSXNamespacedName")
    return object.namespace.name + ":" + object.name.name;
  if (object.type === "JSXMemberExpression")
    return getQualifiedJSXName(object.object) + "." + getQualifiedJSXName(object.property);
  throw new Error("Node had unexpected type: " + object.type);
}
var jsx = (superClass) => class extends superClass {
  jsxReadToken() {
    let out = "", chunkStart = this.state.pos;
    for (; ; ) {
      if (this.state.pos >= this.length)
        throw this.raise(JsxErrors.UnterminatedJsxContent, this.state.startLoc);
      let ch = this.input.charCodeAt(this.state.pos);
      switch (ch) {
        case 60:
        case 123:
          if (this.state.pos === this.state.start) {
            ch === 60 && this.state.canStartJSXElement ? (++this.state.pos, this.finishToken(141)) : super.getTokenFromCode(ch);
            return;
          }
          out += this.input.slice(chunkStart, this.state.pos), this.finishToken(140, out);
          return;
        case 38:
          out += this.input.slice(chunkStart, this.state.pos), out += this.jsxReadEntity(), chunkStart = this.state.pos;
          break;
        case 62:
        case 125:
          this.raise(JsxErrors.UnexpectedToken, this.state.curPosition(), {
            unexpected: this.input[this.state.pos],
            HTMLEntity: ch === 125 ? "&rbrace;" : "&gt;"
          });
        default:
          isNewLine(ch) ? (out += this.input.slice(chunkStart, this.state.pos), out += this.jsxReadNewLine(!0), chunkStart = this.state.pos) : ++this.state.pos;
      }
    }
  }
  jsxReadNewLine(normalizeCRLF) {
    let ch = this.input.charCodeAt(this.state.pos), out;
    return ++this.state.pos, ch === 13 && this.input.charCodeAt(this.state.pos) === 10 ? (++this.state.pos, out = normalizeCRLF ? `
` : `\r
`) : out = String.fromCharCode(ch), ++this.state.curLine, this.state.lineStart = this.state.pos, out;
  }
  jsxReadString(quote) {
    let out = "", chunkStart = ++this.state.pos;
    for (; ; ) {
      if (this.state.pos >= this.length)
        throw this.raise(Errors.UnterminatedString, this.state.startLoc);
      let ch = this.input.charCodeAt(this.state.pos);
      if (ch === quote) break;
      ch === 38 ? (out += this.input.slice(chunkStart, this.state.pos), out += this.jsxReadEntity(), chunkStart = this.state.pos) : isNewLine(ch) ? (out += this.input.slice(chunkStart, this.state.pos), out += this.jsxReadNewLine(!1), chunkStart = this.state.pos) : ++this.state.pos;
    }
    out += this.input.slice(chunkStart, this.state.pos++), this.finishToken(133, out);
  }
  jsxReadEntity() {
    let startPos = ++this.state.pos;
    if (this.codePointAtPos(this.state.pos) === 35) {
      ++this.state.pos;
      let radix = 10;
      this.codePointAtPos(this.state.pos) === 120 && (radix = 16, ++this.state.pos);
      let codePoint = this.readInt(radix, void 0, !1, "bail");
      if (codePoint !== null && codePoint <= 1114111 && this.codePointAtPos(this.state.pos) === 59)
        return ++this.state.pos, String.fromCodePoint(codePoint);
    } else {
      let count = 0, semi = !1;
      for (; count++ < 10 && this.state.pos < this.length && !(semi = this.codePointAtPos(this.state.pos) === 59); )
        ++this.state.pos;
      if (semi) {
        let desc = this.input.slice(startPos, this.state.pos), entity = entities[desc];
        if (++this.state.pos, entity)
          return entity;
      }
    }
    return this.state.pos = startPos, "&";
  }
  jsxReadWord() {
    let ch, start = this.state.pos;
    do
      ch = this.input.charCodeAt(++this.state.pos);
    while (isIdentifierChar(ch) || ch === 45);
    this.finishToken(139, this.input.slice(start, this.state.pos));
  }
  jsxParseIdentifier() {
    let node = this.startNode();
    return this.match(139) ? node.name = this.state.value : tokenIsKeyword(this.state.type) ? node.name = tokenLabelName(this.state.type) : this.unexpected(), this.next(), this.finishNode(node, "JSXIdentifier");
  }
  jsxParseNamespacedName() {
    let startLoc = this.state.startLoc, name2 = this.jsxParseIdentifier();
    if (!this.eat(10)) return name2;
    let node = this.startNodeAt(startLoc);
    return node.namespace = name2, node.name = this.jsxParseIdentifier(), this.finishNode(node, "JSXNamespacedName");
  }
  jsxParseElementName() {
    let startLoc = this.state.startLoc, node = this.jsxParseNamespacedName();
    if (node.type === "JSXNamespacedName")
      return node;
    for (; this.eat(12); ) {
      let newNode = this.startNodeAt(startLoc);
      newNode.object = node, newNode.property = this.jsxParseIdentifier(), node = this.finishNode(newNode, "JSXMemberExpression");
    }
    return node;
  }
  jsxParseAttributeValue() {
    let node;
    switch (this.state.type) {
      case 2:
        return node = this.startNode(), this.setContext(types.brace), this.next(), node = this.jsxParseExpressionContainer(node, types.j_oTag), node.expression.type === "JSXEmptyExpression" && this.raise(JsxErrors.AttributeIsEmpty, node), node;
      case 141:
      case 133:
        return this.parseExprAtom();
      default:
        throw this.raise(JsxErrors.UnsupportedJsxValue, this.state.startLoc);
    }
  }
  jsxParseEmptyExpression() {
    let node = this.startNodeAt(this.state.lastTokEndLoc);
    return this.finishNodeAt(node, "JSXEmptyExpression", this.state.startLoc);
  }
  jsxParseSpreadChild(node) {
    return this.next(), node.expression = this.parseExpression(), this.setContext(types.j_expr), this.state.canStartJSXElement = !0, this.expect(4), this.finishNode(node, "JSXSpreadChild");
  }
  jsxParseExpressionContainer(node, previousContext) {
    if (this.match(4))
      node.expression = this.jsxParseEmptyExpression();
    else {
      let expression = this.parseExpression();
      expression.type === "SequenceExpression" && !expression.extra?.parenthesized && this.raise(JsxErrors.UnexpectedSequenceExpression, expression.expressions[1]), node.expression = expression;
    }
    return this.setContext(previousContext), this.state.canStartJSXElement = !0, this.expect(4), this.finishNode(node, "JSXExpressionContainer");
  }
  jsxParseAttribute() {
    if (this.match(2)) {
      let node2 = this.startNode();
      return this.setContext(types.brace), this.next(), this.expect(17), node2.argument = this.parseMaybeAssignAllowIn(), this.setContext(types.j_oTag), this.state.canStartJSXElement = !0, this.expect(4), this.finishNode(node2, "JSXSpreadAttribute");
    }
    let node = this.startNode();
    return node.name = this.jsxParseNamespacedName(), node.value = this.eat(25) ? this.jsxParseAttributeValue() : null, this.finishNode(node, "JSXAttribute");
  }
  jsxParseOpeningElementAt(startLoc) {
    if (this.eat(142)) {
      let node2 = this.startNodeAt(startLoc);
      return this.finishNode(node2, "JSXOpeningFragment");
    }
    let node = this.startNodeAt(startLoc);
    return node.name = this.jsxParseElementName(), this.jsxParseOpeningElementAfterName(node);
  }
  jsxParseOpeningElementAfterName(node) {
    let attributes = [];
    for (; !this.match(52) && !this.match(142); )
      attributes.push(this.jsxParseAttribute());
    return node.attributes = attributes, node.selfClosing = this.eat(52), this.expect(142), this.finishNode(node, "JSXOpeningElement");
  }
  jsxParseClosingElementAt(startLoc) {
    if (this.eat(142)) {
      let node2 = this.startNodeAt(startLoc);
      return this.finishNode(node2, "JSXClosingFragment");
    }
    let node = this.startNodeAt(startLoc);
    return node.name = this.jsxParseElementName(), this.expect(142), this.finishNode(node, "JSXClosingElement");
  }
  jsxParseElementAt(startLoc) {
    let node = this.startNodeAt(startLoc), children = [], openingElement = this.jsxParseOpeningElementAt(startLoc), closingElement = null;
    if (!openingElement.selfClosing) {
      contents: for (; ; )
        switch (this.state.type) {
          case 141:
            if (startLoc = this.state.startLoc, this.next(), this.eat(52)) {
              closingElement = this.jsxParseClosingElementAt(startLoc);
              break contents;
            }
            children.push(this.jsxParseElementAt(startLoc));
            break;
          case 140:
            children.push(this.parseLiteral(this.state.value, "JSXText"));
            break;
          case 2: {
            let node2 = this.startNode();
            this.setContext(types.brace), this.next(), this.match(17) ? children.push(this.jsxParseSpreadChild(node2)) : children.push(this.jsxParseExpressionContainer(node2, types.j_expr));
            break;
          }
          default:
            this.unexpected();
        }
      isFragment(openingElement) && !isFragment(closingElement) && closingElement !== null ? this.raise(JsxErrors.MissingClosingTagFragment, closingElement) : !isFragment(openingElement) && isFragment(closingElement) ? this.raise(JsxErrors.MissingClosingTagElement, closingElement, {
        openingTagName: getQualifiedJSXName(openingElement.name)
      }) : !isFragment(openingElement) && !isFragment(closingElement) && getQualifiedJSXName(closingElement.name) !== getQualifiedJSXName(openingElement.name) && this.raise(JsxErrors.MissingClosingTagElement, closingElement, {
        openingTagName: getQualifiedJSXName(openingElement.name)
      });
    }
    if (isFragment(openingElement) ? (node.openingFragment = openingElement, node.closingFragment = closingElement) : (node.openingElement = openingElement, node.closingElement = closingElement), node.children = children, this.match(43))
      throw this.raise(JsxErrors.UnwrappedAdjacentJSXElements, this.state.startLoc);
    return isFragment(openingElement) ? this.finishNode(node, "JSXFragment") : this.finishNode(node, "JSXElement");
  }
  jsxParseElement() {
    let startLoc = this.state.startLoc;
    return this.next(), this.jsxParseElementAt(startLoc);
  }
  setContext(newContext) {
    let {
      context
    } = this.state;
    context[context.length - 1] = newContext;
  }
  parseExprAtom(refExpressionErrors) {
    return this.match(141) ? this.jsxParseElement() : this.match(43) && this.input.charCodeAt(this.state.pos) !== 33 ? (this.replaceToken(141), this.jsxParseElement()) : super.parseExprAtom(refExpressionErrors);
  }
  skipSpace() {
    this.curContext().preserveSpace || super.skipSpace();
  }
  getTokenFromCode(code2) {
    let context = this.curContext();
    if (context === types.j_expr) {
      this.jsxReadToken();
      return;
    }
    if (context === types.j_oTag || context === types.j_cTag) {
      if (isIdentifierStart(code2)) {
        this.jsxReadWord();
        return;
      }
      if (code2 === 62) {
        ++this.state.pos, this.finishToken(142);
        return;
      }
      if ((code2 === 34 || code2 === 39) && context === types.j_oTag) {
        this.jsxReadString(code2);
        return;
      }
    }
    if (code2 === 60 && this.state.canStartJSXElement && this.input.charCodeAt(this.state.pos + 1) !== 33) {
      ++this.state.pos, this.finishToken(141);
      return;
    }
    super.getTokenFromCode(code2);
  }
  updateContext(prevType) {
    let {
      context,
      type
    } = this.state;
    if (type === 52 && prevType === 141)
      context.splice(-2, 2, types.j_cTag), this.state.canStartJSXElement = !1;
    else if (type === 141)
      context.push(types.j_oTag);
    else if (type === 142) {
      let out = context[context.length - 1];
      out === types.j_oTag && prevType === 52 || out === types.j_cTag ? (context.pop(), this.state.canStartJSXElement = context[context.length - 1] === types.j_expr) : (this.setContext(types.j_expr), this.state.canStartJSXElement = !0);
    } else
      this.state.canStartJSXElement = tokenComesBeforeExpression(type);
  }
}, TypeScriptScope = class extends Scope {
  tsNames = /* @__PURE__ */ new Map();
}, TypeScriptScopeHandler = class extends ScopeHandler {
  get inTSNamespace() {
    return (this.currentScope().flags & 2048) > 0;
  }
  currentScope() {
    let scope = super.currentScope();
    return scope.flags & 4096 ? this.scopeStack[this.scopeStack.length - 2] : scope;
  }
  createScope(flags) {
    return new TypeScriptScope(flags);
  }
  declareName(name2, bindingType, loc) {
    if (bindingType & 4096) {
      let targetScope = super.currentScope(), importFlag = 32;
      targetScope.flags & 4096 && bindingType & 1024 && (targetScope = this.scopeStack[0], importFlag = 64);
      let type2 = targetScope.tsNames.get(name2) || 0;
      type2 & importFlag && this.parser.raise(Errors.VarRedeclaration, loc, {
        identifierName: name2
      }), targetScope.tsNames.set(name2, type2 | importFlag), this.maybeExportDefined(targetScope, name2);
      return;
    }
    let scope = this.currentScope(), type = scope.tsNames.get(name2) || 0;
    if (bindingType & 1024) {
      this.maybeExportDefined(scope, name2), scope.tsNames.set(name2, type | 16);
      return;
    }
    super.declareName(name2, bindingType, loc), bindingType & 2 && (bindingType & 1 || (this.checkRedeclarationInScope(scope, name2, bindingType, loc), this.maybeExportDefined(scope, name2)), type = type | 1), bindingType & 256 && (type = type | 2), bindingType & 512 && (type = type | 4), bindingType & 128 && (type = type | 8), type && scope.tsNames.set(name2, type);
  }
  isRedeclaredInScope(scope, name2, bindingType) {
    let type = scope.tsNames.get(name2);
    if ((type & 2) > 0) {
      if (bindingType & 256) {
        let isConst = (bindingType & 512) > 0, wasConst = (type & 4) > 0;
        return isConst !== wasConst;
      }
      return !0;
    }
    return bindingType & 128 && (type & 8) > 0 ? scope.names.get(name2) & 2 ? !!(bindingType & 1) : !1 : bindingType & 2 && (type & 1) > 0 ? !0 : super.isRedeclaredInScope(scope, name2, bindingType);
  }
  checkLocalExport(id) {
    let {
      name: name2
    } = id, len = this.scopeStack.length;
    for (let i = len - 1; i >= 0; i--) {
      let scope = this.scopeStack[i];
      if (scope.tsNames.has(name2)) return;
      if (scope.flags & 7168) {
        (scope.deferredExports ??= []).push(id);
        return;
      }
    }
    super.checkLocalExport(id);
  }
}, ExpressionParser = class extends LValParser {
  checkProto(prop, sawProto, refExpressionErrors) {
    if (prop.type === "SpreadElement" || this.isObjectMethod(prop) || prop.computed || prop.shorthand)
      return sawProto;
    let key2 = prop.key;
    return (key2.type === "Identifier" ? key2.name : key2.value) === "__proto__" ? (sawProto && (refExpressionErrors ? refExpressionErrors.doubleProtoLoc === null && (refExpressionErrors.doubleProtoLoc = this.getLoc(key2.start)) : this.raise(Errors.DuplicateProto, key2)), !0) : sawProto;
  }
  shouldExitDescending(expr) {
    return expr.type === "ArrowFunctionExpression" && !expr.extra?.parenthesized;
  }
  getExpression() {
    if (this.enterInitialScopes(), this.nextToken(), this.match(138))
      throw this.raise(Errors.ParseExpressionEmptyInput, this.state.startLoc);
    let expr = this.parseExpression();
    if (!this.match(138))
      throw this.raise(Errors.ParseExpressionExpectsEOF, this.state.startLoc, {
        unexpected: this.input.codePointAt(this.state.start)
      });
    return this.finalizeRemainingComments(), expr.comments = this.comments, expr.errors = this.state.errors, this.optionFlags & 512 && (expr.tokens = createExportedTokens(this.tokens)), expr;
  }
  parseExpression(disallowIn, refExpressionErrors) {
    if (disallowIn ? this.enterDisallowIn() : this.enterAllowIn())
      try {
        return this.parseExpressionBase(refExpressionErrors);
      } finally {
        this.prodParam.exit();
      }
    return this.parseExpressionBase(refExpressionErrors);
  }
  parseExpressionBase(refExpressionErrors) {
    let startLoc = this.state.startLoc, expr = this.parseMaybeAssign(refExpressionErrors);
    if (this.match(8)) {
      let node = this.startNodeAt(startLoc);
      for (node.expressions = [expr]; this.eat(8); )
        node.expressions.push(this.parseMaybeAssign(refExpressionErrors));
      return this.toReferencedList(node.expressions), this.finishNode(node, "SequenceExpression");
    }
    return expr;
  }
  parseMaybeAssignDisallowIn(refExpressionErrors) {
    if (this.enterDisallowIn())
      try {
        return this.parseMaybeAssign(refExpressionErrors);
      } finally {
        this.prodParam.exit();
      }
    return this.parseMaybeAssign(refExpressionErrors);
  }
  parseMaybeAssignAllowIn(refExpressionErrors, isParenItem) {
    if (this.enterAllowIn())
      try {
        return this.parseMaybeAssign(refExpressionErrors, isParenItem);
      } finally {
        this.prodParam.exit();
      }
    return this.parseMaybeAssign(refExpressionErrors, isParenItem);
  }
  setOptionalParametersError(refExpressionErrors) {
    refExpressionErrors.optionalParametersLoc = this.state.startLoc;
  }
  parseMaybeAssign(refExpressionErrors, isParenItem) {
    let startLoc = this.state.startLoc, isYield = this.isContextual(107);
    if (isYield && this.prodParam.hasYield) {
      this.next();
      let left2 = this.parseYield(startLoc);
      return isParenItem && (left2 = this.parseParenItem(left2, startLoc)), left2;
    }
    let ownExpressionErrors, inInitializerScope = !1;
    refExpressionErrors ? ownExpressionErrors = !1 : (refExpressionErrors = new ExpressionErrors(), ownExpressionErrors = !0, this.expressionScope.canBeInParameters() && (this.expressionScope.enter(initializerScope), inInitializerScope = !0)), this.state.canStartArrow = !0;
    let left = this.parseMaybeConditional(refExpressionErrors);
    if (isParenItem && (left = this.parseParenItem(left, startLoc)), tokenIsAssignment(this.state.type) && !(this.match(27) && this.state.lastTokEndLoc.index === this.state.regExpAllowedAt)) {
      let node = this.startNodeAt(startLoc), operator = this.state.value;
      if (node.operator = operator, this.match(25)) {
        this.toAssignable(left, !0), node.left = left;
        let startIndex = startLoc.index;
        refExpressionErrors.doubleProtoLoc != null && refExpressionErrors.doubleProtoLoc.index >= startIndex && (refExpressionErrors.doubleProtoLoc = null), refExpressionErrors.shorthandAssignLoc != null && refExpressionErrors.shorthandAssignLoc.index >= startIndex && (refExpressionErrors.shorthandAssignLoc = null), refExpressionErrors.privateKeyLoc != null && refExpressionErrors.privateKeyLoc.index >= startIndex && (this.checkDestructuringPrivate(refExpressionErrors), refExpressionErrors.privateKeyLoc = null), refExpressionErrors.voidPatternLoc != null && refExpressionErrors.voidPatternLoc.index >= startIndex && (refExpressionErrors.voidPatternLoc = null);
      } else
        node.left = left;
      return this.next(), node.right = this.parseMaybeAssign(), inInitializerScope && this.expressionScope.exit(), this.checkLVal(left, this.finishNode(node, "AssignmentExpression"), void 0, void 0, void 0, void 0, operator === "||=" || operator === "&&=" || operator === "??="), node;
    } else ownExpressionErrors && (this.checkExpressionErrors(refExpressionErrors, !0), inInitializerScope && this.expressionScope.exit());
    if (isYield) {
      let {
        type
      } = this.state;
      if ((this.hasPlugin("v8intrinsic") ? tokenCanStartExpression(type) : tokenCanStartExpression(type) && !this.match(50)) && !this.isAmbiguousPrefixOrIdentifier())
        return this.raiseOverwrite(Errors.YieldNotInGeneratorFunction, startLoc), this.parseYield(startLoc);
    }
    return left;
  }
  parseMaybeConditional(refExpressionErrors) {
    let startLoc = this.state.startLoc, expr = this.parseExprOps(refExpressionErrors);
    return this.shouldExitDescending(expr) ? expr : this.parseConditional(expr, startLoc, refExpressionErrors);
  }
  parseConditional(expr, startLoc, refExpressionErrors) {
    if (this.eat(13)) {
      let node = this.startNodeAt(startLoc);
      return node.test = expr, node.consequent = this.parseMaybeAssignAllowIn(), this.expect(10), node.alternate = this.parseMaybeAssign(), this.finishNode(node, "ConditionalExpression");
    }
    return expr;
  }
  parseMaybeUnaryOrPrivate(refExpressionErrors) {
    return this.match(137) ? this.parsePrivateName() : this.parseMaybeUnary(refExpressionErrors);
  }
  parseExprOps(refExpressionErrors) {
    let startLoc = this.state.startLoc, expr = this.parseMaybeUnaryOrPrivate(refExpressionErrors);
    return this.shouldExitDescending(expr) ? expr : this.parseExprOp(expr, startLoc, -1);
  }
  isEscapedKeywordOperatorAfterLineBreak() {
    return tokenIsKeyword(this.state.type) && this.state.containsEsc && this.hasPrecedingLineBreak();
  }
  isBinaryOperator(op) {
    return tokenIsOperator(op) && (this.prodParam.hasIn || op !== 54) && !this.isEscapedKeywordOperatorAfterLineBreak();
  }
  parseExprOp(left, leftStartLoc, minPrec) {
    if (this.isPrivateName(left)) {
      let value = this.getPrivateNameSV(left), op = this.state.type;
      (minPrec >= tokenOperatorPrecedence(54) || op !== 54 || !this.isBinaryOperator(op)) && this.raise(Errors.PrivateInExpectedIn, leftStartLoc, {
        identifierName: value
      }), this.classScope.usePrivateName(value, leftStartLoc);
    }
    for (; ; ) {
      let suffixed = this.parseExprOpSuffix(left, leftStartLoc, minPrec);
      if (suffixed) {
        left = suffixed;
        continue;
      }
      let op = this.state.type;
      if (!this.isBinaryOperator(op)) return left;
      let prec = tokenOperatorPrecedence(op);
      if (prec > minPrec) {
        if (op === 35 && (this.expectPlugin("pipelineOperator"), this.prodParam.inFSharpPipelineDirectBody))
          return left;
        let node = this.startNodeAt(leftStartLoc);
        node.left = left, node.operator = this.state.value;
        let logical = op === 37 || op === 38, coalesce = op === 36;
        coalesce && (prec = tokenOperatorPrecedence(38)), this.next(), node.right = this.parseExprOpRightExpr(op, prec), left = this.finishNode(node, logical || coalesce ? "LogicalExpression" : "BinaryExpression");
        let nextOp = this.state.type;
        if (coalesce && (nextOp === 37 || nextOp === 38) || logical && nextOp === 36)
          throw this.raise(Errors.MixingCoalesceWithLogical, this.state.startLoc);
      } else
        return left;
    }
  }
  parseExprOpSuffix(_left, _leftStartLoc, _minPrec) {
    return null;
  }
  parseExprOpRightExpr(op, prec) {
    switch (op) {
      case 35:
        switch (this.getPluginOption("pipelineOperator", "proposal")) {
          case "hack":
            return this.withTopicBindingContext(() => this.parseHackPipeBody());
          case "fsharp":
            return this.parseFSharpPipelineBody(prec);
        }
      default:
        return this.parseExprOpBaseRightExpr(op, prec);
    }
  }
  parseExprOpBaseRightExpr(op, prec) {
    let startLoc = this.state.startLoc;
    return this.state.canStartArrow = !1, this.parseExprOp(this.parseMaybeUnaryOrPrivate(), startLoc, tokenIsRightAssociative(op) ? prec - 1 : prec);
  }
  parseHackPipeBody() {
    let {
      startLoc
    } = this.state, body = this.parseMaybeAssign();
    return UnparenthesizedPipeBodyDescriptions.has(body.type) && !body.extra?.parenthesized && this.raise(Errors.PipeUnparenthesizedBody, startLoc, {
      type: body.type
    }), this.topicReferenceWasUsedInCurrentContext() || this.raise(Errors.PipeTopicUnused, startLoc), body;
  }
  checkExponentialAfterUnary(node) {
    this.match(53) && this.raise(Errors.UnexpectedTokenUnaryExponentiation, node.argument);
  }
  parseMaybeUnary(refExpressionErrors, sawUnary) {
    let startLoc = this.state.startLoc, isAwait = this.isContextual(93);
    if (isAwait && this.recordAwaitIfAllowed()) {
      this.next();
      let expr2 = this.parseAwait(startLoc);
      return sawUnary || this.checkExponentialAfterUnary(expr2), expr2;
    }
    if (tokenIsPrefix(this.state.type)) {
      let update = this.match(30), node = this.startNode();
      node.operator = this.state.value, node.prefix = !0, this.state.canStartArrow = !1, this.match(68) && this.expectPlugin("throwExpressions");
      let isDelete = this.match(85);
      if (this.next(), node.argument = this.parseMaybeUnary(null, !0), this.checkExpressionErrors(refExpressionErrors, !0), this.state.strict && isDelete) {
        let arg = unwrapParenthesizedExpression(node.argument);
        arg.type === "Identifier" ? this.raise(Errors.StrictDelete, node) : this.hasPropertyAsPrivateName(arg) && this.raise(Errors.DeletePrivateField, node);
      }
      if (!update)
        return sawUnary || this.checkExponentialAfterUnary(node), this.finishNode(node, "UnaryExpression");
      let result = this.finishNode(node, "UpdateExpression");
      return this.checkLVal(result.argument, result), result;
    }
    let expr = this.parseUpdate(refExpressionErrors);
    if (isAwait) {
      let {
        type
      } = this.state;
      if ((this.hasPlugin("v8intrinsic") ? tokenCanStartExpression(type) : tokenCanStartExpression(type) && !this.match(50)) && !this.isAmbiguousPrefixOrIdentifier())
        return this.raiseOverwrite(Errors.AwaitNotInAsyncContext, startLoc), this.parseAwait(startLoc);
    }
    return expr;
  }
  parseUpdate(refExpressionErrors) {
    let startLoc = this.state.startLoc, expr = this.parseExprSubscripts(refExpressionErrors);
    if (this.checkExpressionErrors(refExpressionErrors, !1)) return expr;
    for (; tokenIsPostfix(this.state.type) && !this.canInsertSemicolon(); ) {
      let node = this.startNodeAt(startLoc);
      node.operator = this.state.value, node.prefix = !1, node.argument = expr, this.next(), this.checkLVal(expr, expr = this.finishNode(node, "UpdateExpression"));
    }
    return expr;
  }
  parseExprSubscripts(refExpressionErrors) {
    let startLoc = this.state.startLoc;
    if (refExpressionErrors != null && (this.match(2) || this.match(0))) {
      let atomExpressionErrors = new ExpressionErrors(), expr2 = this.parseExprAtom(atomExpressionErrors), result = this.parseSubscripts(expr2, startLoc);
      return result !== expr2 ? this.checkExpressionErrors(atomExpressionErrors, !0) : (refExpressionErrors.shorthandAssignLoc ??= atomExpressionErrors.shorthandAssignLoc, refExpressionErrors.doubleProtoLoc ??= atomExpressionErrors.doubleProtoLoc, refExpressionErrors.privateKeyLoc ??= atomExpressionErrors.privateKeyLoc, refExpressionErrors.optionalParametersLoc ??= atomExpressionErrors.optionalParametersLoc, refExpressionErrors.voidPatternLoc ??= atomExpressionErrors.voidPatternLoc), result;
    }
    let expr = this.parseExprAtom(refExpressionErrors);
    return this.shouldExitDescending(expr) ? expr : this.parseSubscripts(expr, startLoc);
  }
  parseSubscripts(base, startLoc, noCalls) {
    switch (this.state.type) {
      case 6:
      case 11:
        if (noCalls) return base;
        break;
      case 12:
      case 14:
      case 0:
      case 20:
      case 21:
      case 31:
      case 43:
      case 47:
        break;
      default:
        return base;
    }
    let state = {
      optionalChainMember: !1,
      maybeAsyncArrow: this.atPossibleAsyncArrow(base),
      stop: !1
    };
    do
      base = this.parseSubscript(base, startLoc, noCalls, state), state.maybeAsyncArrow = !1;
    while (!state.stop);
    return base;
  }
  parseSubscript(base, startLoc, noCalls, state) {
    let {
      type
    } = this.state;
    if (!noCalls && type === 11)
      return this.parseBind(base, startLoc, state);
    if (tokenIsTemplate(type))
      return this.parseTaggedTemplateExpression(base, startLoc, state);
    let optional = !1;
    if (type === 14) {
      if (noCalls && (this.raise(Errors.OptionalChainingNoNew, this.state.startLoc), this.lookaheadCharCode() === 40))
        return this.stopParseSubscript(base, state);
      state.optionalChainMember = optional = !0, this.next();
    }
    if (!noCalls && this.match(6))
      return this.parseCoverCallAndAsyncArrowHead(base, startLoc, state, optional);
    {
      let computed = this.eat(0);
      return computed || optional || this.eat(12) ? this.parseMember(base, startLoc, state, computed, optional) : this.stopParseSubscript(base, state);
    }
  }
  stopParseSubscript(base, state) {
    return state.stop = !0, base;
  }
  parseMember(base, startLoc, state, computed, optional) {
    let node = this.startNodeAt(startLoc);
    return node.object = base, node.computed = computed, computed ? (node.property = this.parseExpression(), this.expect(1)) : this.match(137) ? (base.type === "Super" && this.raise(Errors.SuperPrivateField, startLoc), this.classScope.usePrivateName(this.state.value, this.state.startLoc), node.property = this.parsePrivateName()) : node.property = this.parseIdentifier(!0), state.optionalChainMember ? (node.optional = optional, this.finishNode(node, "OptionalMemberExpression")) : this.finishNode(node, "MemberExpression");
  }
  parseBind(base, startLoc, state) {
    let node = this.startNodeAt(startLoc);
    node.object = base, this.next();
    let callee = this.parseNoCallExpr((base2) => {
      throw this.raise(Errors.UnsupportedBindRHS, base2);
    });
    if (callee.type === "Super" || callee.type === "Import")
      throw this.raise(Errors.UnsupportedBindRHS, callee);
    return node.callee = callee, state.stop = !0, this.parseSubscripts(this.finishNode(node, "BindExpression"), startLoc, !1);
  }
  parseCoverCallAndAsyncArrowHead(base, startLoc, state, optional) {
    let refExpressionErrors = null;
    this.next();
    let node = this.startNodeAt(startLoc);
    node.callee = base;
    let {
      maybeAsyncArrow,
      optionalChainMember
    } = state;
    maybeAsyncArrow && (this.expressionScope.enter(newAsyncArrowScope()), refExpressionErrors = new ExpressionErrors()), optionalChainMember && (node.optional = optional), optional ? node.arguments = this.parseCallExpressionArguments() : node.arguments = this.parseCallExpressionArguments(base.type !== "Super", node, refExpressionErrors);
    let finishedNode = this.finishCallExpression(node, optionalChainMember);
    if (maybeAsyncArrow && !optional) {
      let errorsLength = this.state.errors.length, asyncArrowHead = this.parseAsyncArrowHead(startLoc);
      if (asyncArrowHead) {
        let returnTypeErrors = this.state.errors.length > errorsLength ? this.state.errors.splice(errorsLength) : void 0;
        return state.stop = !0, this.checkDestructuringPrivate(refExpressionErrors), this.expressionScope.validateAsPattern(), this.expressionScope.exit(), returnTypeErrors && this.state.errors.push(...returnTypeErrors), this.parseAsyncArrowFromCallExpression(asyncArrowHead, finishedNode);
      }
    }
    return maybeAsyncArrow && (this.checkExpressionErrors(refExpressionErrors, !0), this.expressionScope.exit()), this.toReferencedList(node.arguments), finishedNode;
  }
  parseTaggedTemplateExpression(base, startLoc, state) {
    let node = this.startNodeAt(startLoc);
    return node.tag = base, node.quasi = this.parseTemplate(!0), state.optionalChainMember && this.raise(Errors.OptionalChainingNoTemplate, startLoc), this.finishNode(node, "TaggedTemplateExpression");
  }
  atPossibleAsyncArrow(base) {
    return base.type === "Identifier" && base.name === "async" && this.state.lastTokEndLoc.index === base.end && !this.canInsertSemicolon() && base.end - base.start === 5 && this.state.canStartArrow;
  }
  finishCallExpression(node, optional) {
    if (node.callee.type === "Import")
      if (node.arguments.length === 0 || node.arguments.length > 2)
        this.raise(Errors.ImportCallArity, node);
      else
        for (let arg of node.arguments)
          arg.type === "SpreadElement" && this.raise(Errors.ImportCallSpreadArgument, arg);
    return this.finishNode(node, optional ? "OptionalCallExpression" : "CallExpression");
  }
  parseCallExpressionArguments(allowPlaceholder, nodeForExtra, refExpressionErrors) {
    let elts = [], first = !0;
    for (; !this.eat(7); ) {
      if (first)
        first = !1;
      else if (this.expect(8), this.match(7)) {
        nodeForExtra && this.addTrailingCommaExtraToNode(nodeForExtra), this.next();
        break;
      }
      let elt = this.parseExprListItem(7, !1, refExpressionErrors, allowPlaceholder);
      elt !== null && elts.push(elt);
    }
    return elts;
  }
  parseAsyncArrowHead(startLoc) {
    return this.match(15) && !this.canInsertSemicolon() ? this.startNodeAt(startLoc) : void 0;
  }
  parseAsyncArrowFromCallExpression(node, call2) {
    return this.resetPreviousNodeTrailingComments(call2), this.expect(15), this.parseArrowExpression(node, call2.arguments, !0, call2.extra?.trailingCommaLoc), call2.innerComments && setInnerComments(node, call2.innerComments), call2.callee.trailingComments && setInnerComments(node, call2.callee.trailingComments), node;
  }
  parseNoCallExpr(onUnparenthesizedImportExpression) {
    let startLoc = this.state.startLoc, isImport = this.match(79);
    this.state.canStartArrow = !1;
    let base = this.parseExprAtom();
    return isImport && base.type === "ImportExpression" && onUnparenthesizedImportExpression(base), this.parseSubscripts(base, startLoc, !0);
  }
  parseExprAtom(refExpressionErrors) {
    let node, decorators = null, {
      type
    } = this.state;
    switch (type) {
      case 75:
        return this.parseSuper();
      case 79:
        return node = this.startNode(), this.next(), this.match(12) ? this.parseImportMetaPropertyOrPhaseCallOrSyncCall(node) : this.match(6) ? this.optionFlags & 1024 ? this.parseImportCall(node) : this.finishNode(node, "Import") : (this.raise(Errors.UnsupportedImport, this.state.lastTokStartLoc), this.finishNode(node, "Import"));
      case 74:
        return node = this.startNode(), this.next(), this.finishNode(node, "ThisExpression");
      case 86:
        return this.parseDo(this.startNode(), !1);
      case 52:
      case 27:
        return this.readRegexp(), this.parseRegExpLiteral(this.state.value);
      case 134:
        return this.parseNumericLiteral(this.state.value);
      case 135:
        return this.parseBigIntLiteral(this.state.value);
      case 133:
        return this.parseStringLiteral(this.state.value);
      case 80:
        return this.parseNullLiteral();
      case 81:
        return this.parseBooleanLiteral(!0);
      case 82:
        return this.parseBooleanLiteral(!1);
      case 6:
        return this.parseParenAndDistinguishExpression(this.state.canStartArrow);
      case 0:
        return this.parseArrayLike(1, refExpressionErrors);
      case 2:
        return this.parseObjectLike(4, !1, refExpressionErrors);
      case 64:
        return this.parseFunctionOrFunctionSent();
      case 22:
        decorators = this.parseDecorators();
      case 76:
        return this.parseClass(this.maybeTakeDecorators(decorators, this.startNode()), !1);
      case 73:
        return this.parseNewOrNewTarget();
      case 21:
      case 20:
        return this.parseTemplate(!1);
      case 11: {
        node = this.startNode(), this.next(), node.object = null;
        let callee = node.callee = this.parseNoCallExpr((base) => {
          throw this.raise(Errors.UnsupportedBind, base);
        });
        if (callee.type === "MemberExpression")
          return this.finishNode(node, "BindExpression");
        throw this.raise(Errors.UnsupportedBind, callee);
      }
      case 137:
        return this.raise(Errors.PrivateInExpectedIn, this.state.startLoc, {
          identifierName: this.state.value
        }), this.parsePrivateName();
      case 29:
        return this.parseTopicReferenceThenEqualsSign(50, "%");
      case 28:
        return this.parseTopicReferenceThenEqualsSign(40, "^");
      case 33:
      case 34:
        return this.parseTopicReference("hack");
      case 40:
      case 50:
      case 23: {
        let pipeProposal = this.getPluginOption("pipelineOperator", "proposal");
        if (pipeProposal)
          return this.parseTopicReference(pipeProposal);
        throw this.unexpected();
      }
      case 43: {
        let lookaheadCh = this.input.codePointAt(this.nextTokenStart());
        throw (isIdentifierStart(lookaheadCh) || lookaheadCh === 62) && this.expectOnePlugin(["jsx", "flow", "typescript"]), this.unexpected();
      }
      default:
        if (tokenIsIdentifier(type)) {
          if (this.isContextual(126) && this.state.start !== this.classHeritageStart && this.lookaheadInLineCharCode() === 123)
            return this.parseModuleExpression();
          let {
            canStartArrow,
            containsEsc
          } = this.state, id = this.parseIdentifier();
          if (!containsEsc && id.name === "async" && !this.canInsertSemicolon()) {
            let {
              type: type2
            } = this.state;
            if (type2 === 64)
              return this.resetPreviousNodeTrailingComments(id), this.next(), this.parseAsyncFunctionExpression(this.startNodeAtNode(id));
            if (tokenIsIdentifier(type2))
              return canStartArrow && this.lookaheadCharCode() === 61 ? this.parseAsyncArrowUnaryFunction(this.startNodeAtNode(id)) : id;
            if (type2 === 86)
              return this.resetPreviousNodeTrailingComments(id), this.parseDo(this.startNodeAtNode(id), !0);
          }
          return canStartArrow && this.match(15) && !this.canInsertSemicolon() ? (this.next(), this.parseArrowExpression(this.startNodeAtNode(id), [id], !1)) : id;
        } else
          throw this.unexpected();
    }
  }
  parseTopicReferenceThenEqualsSign(topicTokenType, topicTokenValue) {
    let pipeProposal = this.getPluginOption("pipelineOperator", "proposal");
    if (pipeProposal)
      return this.state.type = topicTokenType, this.state.value = topicTokenValue, this.state.pos--, this.state.end--, this.state.endLoc = createPositionWithColumnOffset(this.state.endLoc, -1), this.parseTopicReference(pipeProposal);
    throw this.unexpected();
  }
  parseTopicReference(pipeProposal) {
    let node = this.startNode(), startLoc = this.state.startLoc, tokenType = this.state.type;
    return this.next(), this.finishTopicReference(node, startLoc, pipeProposal, tokenType);
  }
  finishTopicReference(node, startLoc, pipeProposal, tokenType) {
    if (this.testTopicReferenceConfiguration(pipeProposal, startLoc, tokenType))
      return this.topicReferenceIsAllowedInCurrentContext() || this.raise(Errors.PipeTopicUnbound, startLoc), this.registerTopicReference(), this.finishNode(node, "TopicReference");
    throw this.raise(Errors.PipeTopicUnconfiguredToken, startLoc, {
      token: tokenLabelName(tokenType)
    });
  }
  testTopicReferenceConfiguration(pipeProposal, startLoc, tokenType) {
    if (pipeProposal === "hack")
      return this.hasPlugin(["pipelineOperator", {
        topicToken: tokenLabelName(tokenType)
      }]);
    throw this.raise(Errors.PipeTopicRequiresHackPipes, startLoc);
  }
  parseAsyncArrowUnaryFunction(node) {
    this.prodParam.enter(functionFlags(!0, this.prodParam.hasYield));
    let params = [this.parseIdentifier()];
    return this.prodParam.exit(), this.hasPrecedingLineBreak() && this.raise(Errors.LineTerminatorBeforeArrow, this.state.curPosition()), this.expect(15), this.parseArrowExpression(node, params, !0);
  }
  parseDo(node, isAsync) {
    this.expectPlugin("doExpressions"), isAsync && this.expectPlugin("asyncDoExpressions"), node.async = isAsync, this.next();
    let oldLabels = this.state.labels;
    return this.state.labels = [], isAsync ? (this.expressionScope.enter(sharedExpressionScope), this.prodParam.enter(2), node.body = this.parseBlock(), this.prodParam.exit(), this.expressionScope.exit()) : node.body = this.parseBlock(), this.state.labels = oldLabels, this.finishNode(node, "DoExpression");
  }
  parseSuper() {
    let node = this.startNode();
    return this.next(), this.match(6) && !this.scope.allowDirectSuper ? this.raise(Errors.SuperNotAllowed, node) : this.scope.allowSuper || this.raise(Errors.UnexpectedSuper, node), !this.match(6) && !this.match(0) && !this.match(12) && this.raise(Errors.UnsupportedSuper, node), this.finishNode(node, "Super");
  }
  parsePrivateName() {
    let node = this.startNode(), id = this.startNodeAt(createPositionWithColumnOffset(this.state.startLoc, 1)), name2 = this.state.value;
    return this.next(), node.id = this.createIdentifier(id, name2), this.finishNode(node, "PrivateName");
  }
  parseFunctionOrFunctionSent() {
    let node = this.startNode();
    if (this.next(), this.prodParam.hasYield && this.match(12)) {
      let meta = this.createIdentifier(this.startNodeAtNode(node), "function");
      return this.next(), this.match(100) ? this.expectPlugin("functionSent") : this.hasPlugin("functionSent") || this.unexpected(), this.parseMetaProperty(node, meta, "sent");
    }
    return this.parseFunction(node);
  }
  parseMetaProperty(node, meta, propertyName) {
    node.meta = meta;
    let containsEsc = this.state.containsEsc;
    return node.property = this.parseIdentifier(!0), (node.property.name !== propertyName || containsEsc) && this.raise(Errors.UnsupportedMetaProperty, node.property, {
      target: meta.name,
      onlyValidPropertyName: propertyName
    }), this.finishNode(node, "MetaProperty");
  }
  parseImportMetaPropertyOrPhaseCallOrSyncCall(node) {
    if (this.next(), this.isContextual(102) || this.isContextual(94)) {
      let isSource = this.match(102);
      return this.expectPlugin(isSource ? "sourcePhaseImports" : "deferredImportEvaluation"), this.next(), node.phase = isSource ? "source" : "defer", this.parseImportCall(node);
    } else {
      if (this.isContextual(105))
        return this.expectPlugin("importSync"), this.next(), node.sync = !0, this.parseImportCall(node);
      {
        let id = this.createIdentifierAt(this.startNodeAtNode(node), "import", this.state.lastTokStartLoc);
        return this.isContextual(98) && (this.inModule || this.raise(Errors.ImportMetaOutsideModule, id), this.sawUnambiguousESM = !0), this.parseMetaProperty(node, id, "meta");
      }
    }
  }
  parseLiteralAtNode(value, type, node) {
    return this.addExtra(node, "rawValue", value), this.addExtra(node, "raw", this.input.slice(this.offsetToSourcePos(node.start), this.state.end)), node.value = value, this.next(), this.finishNode(node, type);
  }
  parseLiteral(value, type) {
    let node = this.startNode();
    return this.parseLiteralAtNode(value, type, node);
  }
  parseStringLiteral(value) {
    return this.parseLiteral(value, "StringLiteral");
  }
  parseNumericLiteral(value) {
    return this.parseLiteral(value, "NumericLiteral");
  }
  parseBigIntLiteral(value) {
    let bigInt;
    try {
      bigInt = BigInt(value);
    } catch {
      bigInt = null;
    }
    return this.parseLiteral(bigInt, "BigIntLiteral");
  }
  parseRegExpLiteral(value) {
    let node = this.startNode();
    return this.addExtra(node, "raw", this.input.slice(this.offsetToSourcePos(node.start), this.state.end)), node.pattern = value.pattern, node.flags = value.flags, this.next(), this.finishNode(node, "RegExpLiteral");
  }
  parseBooleanLiteral(value) {
    let node = this.startNode();
    return node.value = value, this.next(), this.finishNode(node, "BooleanLiteral");
  }
  parseNullLiteral() {
    let node = this.startNode();
    return this.next(), this.finishNode(node, "NullLiteral");
  }
  parseParenAndDistinguishExpression(canStartArrow) {
    let startLoc = this.state.startLoc, val;
    this.next(), this.expressionScope.enter(newArrowHeadScope());
    let innerStartLoc = this.state.startLoc, exprList = [], refExpressionErrors = new ExpressionErrors(), first = !0, spreadStartLoc, optionalCommaStartLoc;
    for (; !this.match(7); ) {
      if (first)
        first = !1;
      else if (this.expect(8, refExpressionErrors.optionalParametersLoc === null ? null : refExpressionErrors.optionalParametersLoc), this.match(7)) {
        optionalCommaStartLoc = this.state.startLoc;
        break;
      }
      if (this.match(17)) {
        let spreadNodeStartLoc = this.state.startLoc;
        if (spreadStartLoc = this.state.startLoc, exprList.push(this.parseParenItem(this.parseRestBinding(), spreadNodeStartLoc)), !this.checkCommaAfterRest(41))
          break;
      } else
        exprList.push(this.parseMaybeAssignAllowInOrVoidPattern(7, refExpressionErrors, !0));
    }
    let innerEndLoc = this.state.lastTokEndLoc;
    this.expect(7);
    let arrowNode;
    return canStartArrow && this.shouldParseArrow(exprList) && (arrowNode = this.parseArrow(this.startNodeAt(startLoc))) ? (this.checkDestructuringPrivate(refExpressionErrors), this.expressionScope.validateAsPattern(), this.expressionScope.exit(), this.parseArrowExpression(arrowNode, exprList, !1), arrowNode) : (this.expressionScope.exit(), exprList.length || this.unexpected(this.state.lastTokStartLoc), optionalCommaStartLoc && this.unexpected(optionalCommaStartLoc), spreadStartLoc && this.unexpected(spreadStartLoc), this.checkExpressionErrors(refExpressionErrors, !0), this.toReferencedList(exprList, !0), exprList.length > 1 ? (val = this.startNodeAt(innerStartLoc), val.expressions = exprList, this.finishNode(val, "SequenceExpression"), this.resetEndLocation(val, innerEndLoc)) : val = exprList[0], this.wrapParenthesis(startLoc, val));
  }
  wrapParenthesis(startLoc, expression) {
    if (!(this.optionFlags & 2048))
      return this.addExtra(expression, "parenthesized", !0), this.addExtra(expression, "parenStart", startLoc.index), this.takeSurroundingComments(expression, startLoc.index, this.state.lastTokEndLoc.index), expression;
    let parenExpression = this.startNodeAt(startLoc);
    return parenExpression.expression = expression, this.finishNode(parenExpression, "ParenthesizedExpression");
  }
  shouldParseArrow(params) {
    return !this.canInsertSemicolon();
  }
  parseArrow(node) {
    if (this.eat(15))
      return node;
  }
  parseParenItem(node, startLoc) {
    return node;
  }
  parseNewOrNewTarget() {
    let node = this.startNode(), isClassHeritageStart = this.state.start === this.classHeritageStart;
    if (this.next(), isClassHeritageStart && (this.classHeritageStart = this.state.start), this.match(12)) {
      let meta = this.createIdentifier(this.startNodeAtNode(node), "new");
      this.next();
      let metaProp = this.parseMetaProperty(node, meta, "target");
      return this.scope.allowNewTarget || this.raise(Errors.UnexpectedNewTarget, metaProp), metaProp;
    }
    return this.parseNew(node);
  }
  parseNew(node) {
    if (this.parseNewCallee(node), this.eat(6)) {
      let args = this.parseExprList(7);
      this.toReferencedList(args), node.arguments = args;
    } else
      node.arguments = [];
    return this.finishNode(node, "NewExpression");
  }
  parseNewCallee(node) {
    let callee = this.parseNoCallExpr((base) => {
      this.raise(Errors.ImportCallNotNewExpression, base, base);
    });
    node.callee = callee, callee.type === "Import" && this.raise(Errors.ImportCallNotNewExpression, callee), callee.type === "Super" && this.raise(Errors.SuperCallNotNewExpression, callee);
  }
  parseTemplateElement(isTagged) {
    let {
      start,
      startLoc,
      end,
      value
    } = this.state, elemStart = start + 1, elem = this.startNodeAt(createPositionWithColumnOffset(startLoc, 1));
    value === null && (isTagged || this.raise(Errors.InvalidEscapeSequenceTemplate, createPositionWithColumnOffset(this.state.firstInvalidTemplateEscapePos, 1)));
    let isTail = this.match(20), endOffset = isTail ? -1 : -2, elemEnd = end + endOffset;
    elem.value = {
      raw: this.input.slice(elemStart, elemEnd).replace(/\r\n?/g, `
`),
      cooked: value === null ? null : value.slice(1, endOffset)
    }, elem.tail = isTail, this.next();
    let finishedNode = this.finishNode(elem, "TemplateElement");
    return this.resetEndLocation(finishedNode, createPositionWithColumnOffset(this.state.lastTokEndLoc, endOffset)), finishedNode;
  }
  parseTemplate(isTagged) {
    let node = this.startNode(), curElt = this.parseTemplateElement(isTagged), quasis = [curElt], substitutions = [];
    for (; !curElt.tail; )
      substitutions.push(this.parseTemplateSubstitution()), this.readTemplateContinuation(), quasis.push(curElt = this.parseTemplateElement(isTagged));
    return node.expressions = substitutions, node.quasis = quasis, this.finishNode(node, "TemplateLiteral");
  }
  parseTemplateSubstitution() {
    return this.parseExpression();
  }
  parseObjectLike(close, isPattern, refExpressionErrors) {
    let sawProto = !1, first = !0, node = this.startNode();
    for (node.properties = [], this.next(); !this.match(close); ) {
      if (first)
        first = !1;
      else if (this.expect(8), this.match(close)) {
        this.addTrailingCommaExtraToNode(node);
        break;
      }
      let prop;
      isPattern ? prop = this.parseBindingProperty() : (prop = this.parsePropertyDefinition(refExpressionErrors), sawProto = this.checkProto(prop, sawProto, refExpressionErrors)), node.properties.push(prop);
    }
    this.next();
    let type = isPattern ? "ObjectPattern" : "ObjectExpression";
    return this.finishNode(node, type);
  }
  addTrailingCommaExtraToNode(node) {
    this.addExtra(node, "trailingComma", this.state.lastTokStartLoc.index), this.addExtra(node, "trailingCommaLoc", this.state.lastTokStartLoc, !1);
  }
  maybeAsyncOrAccessorProp(prop) {
    return !prop.computed && prop.key.type === "Identifier" && (this.isLiteralPropertyName() || this.match(0) || this.match(51));
  }
  parsePropertyDefinition(refExpressionErrors) {
    let decorators = [], decoratorsStartLoc = this.state.startLoc;
    if (this.match(22))
      for (this.hasPlugin("decorators") && this.raise(Errors.UnsupportedPropertyDecorator, decoratorsStartLoc); this.match(22); )
        decorators.push(this.parseDecorator());
    if (this.match(17))
      return decorators.length && this.unexpected(), this.parseSpread();
    let prop = this.startNodeAt(decoratorsStartLoc), isAsync = !1, isAccessor = !1;
    decorators.length && (prop.decorators = decorators), prop.method = !1;
    let startLoc = this.state.startLoc, isGenerator = this.eat(51);
    this.parsePropertyNamePrefixOperator(prop);
    let containsEsc = this.state.containsEsc;
    if (this.parsePropertyName(prop, refExpressionErrors), !isGenerator && !containsEsc && this.maybeAsyncOrAccessorProp(prop)) {
      let {
        key: key2
      } = prop, keyName = key2.name;
      keyName === "async" && !this.hasPrecedingLineBreak() && (isAsync = !0, this.resetPreviousNodeTrailingComments(key2), isGenerator = this.eat(51), this.parsePropertyName(prop)), (keyName === "get" || keyName === "set") && (isAccessor = !0, this.resetPreviousNodeTrailingComments(key2), prop.kind = keyName, this.match(51) && (isGenerator = !0, this.raise(Errors.AccessorIsGenerator, this.state.curPosition(), {
        kind: keyName
      }), this.next()), this.parsePropertyName(prop));
    }
    return this.parseObjPropValue(prop, startLoc, isGenerator, isAsync, !1, isAccessor, refExpressionErrors);
  }
  getGetterSetterExpectedParamCount(method) {
    return method.kind === "get" ? 0 : 1;
  }
  getObjectOrClassMethodParams(method) {
    return method.params;
  }
  checkGetterSetterParams(method) {
    let paramCount = this.getGetterSetterExpectedParamCount(method), params = this.getObjectOrClassMethodParams(method);
    params.length !== paramCount && this.raise(method.kind === "get" ? Errors.BadGetterArity : Errors.BadSetterArity, method), method.kind === "set" && params[params.length - 1]?.type === "RestElement" && this.raise(Errors.BadSetterRestParameter, method);
  }
  parseObjectMethod(prop, isGenerator, isAsync, isPattern, isAccessor) {
    if (isAccessor) {
      let finishedProp = this.parseMethod(prop, isGenerator, !1, !1, !1, "ObjectMethod");
      return this.checkGetterSetterParams(finishedProp), finishedProp;
    }
    if (isAsync || isGenerator || this.match(6))
      return isPattern && this.unexpected(), prop.kind = "method", prop.method = !0, this.parseMethod(prop, isGenerator, isAsync, !1, !1, "ObjectMethod");
  }
  parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors) {
    if (prop.shorthand = !1, this.eat(10))
      return prop.value = isPattern ? this.parseMaybeDefault(this.state.startLoc) : this.parseMaybeAssignAllowInOrVoidPattern(4, refExpressionErrors), this.finishObjectProperty(prop);
    if (!prop.computed && prop.key.type === "Identifier") {
      if (this.checkReservedWord(prop.key.name, prop.key.start, !0, !1), isPattern)
        prop.value = this.parseMaybeDefault(startLoc, this.cloneIdentifier(prop.key));
      else if (this.match(25)) {
        let shorthandAssignLoc = this.state.startLoc;
        refExpressionErrors != null ? refExpressionErrors.shorthandAssignLoc === null && (refExpressionErrors.shorthandAssignLoc = shorthandAssignLoc) : this.raise(Errors.InvalidCoverInitializedName, shorthandAssignLoc), prop.value = this.parseMaybeDefault(startLoc, this.cloneIdentifier(prop.key));
      } else
        prop.value = this.cloneIdentifier(prop.key);
      return prop.shorthand = !0, this.finishObjectProperty(prop);
    }
  }
  finishObjectProperty(node) {
    return this.finishNode(node, "ObjectProperty");
  }
  parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors) {
    let node = this.parseObjectMethod(prop, isGenerator, isAsync, isPattern, isAccessor) || this.parseObjectProperty(prop, startLoc, isPattern, refExpressionErrors);
    return node || this.unexpected(), node;
  }
  parsePropertyName(prop, refExpressionErrors) {
    if (this.eat(0))
      prop.computed = !0, prop.key = this.parseMaybeAssignAllowIn(), this.expect(1);
    else {
      let {
        type,
        value
      } = this.state, key2;
      if (tokenIsKeywordOrIdentifier(type))
        key2 = this.parseIdentifier(!0);
      else
        switch (type) {
          case 134:
            key2 = this.parseNumericLiteral(value);
            break;
          case 133:
            key2 = this.parseStringLiteral(value);
            break;
          case 135:
            key2 = this.parseBigIntLiteral(value);
            break;
          case 137: {
            let privateKeyLoc = this.state.startLoc;
            refExpressionErrors != null ? refExpressionErrors.privateKeyLoc === null && (refExpressionErrors.privateKeyLoc = privateKeyLoc) : this.raise(Errors.UnexpectedPrivateField, privateKeyLoc), key2 = this.parsePrivateName();
            break;
          }
          default:
            throw this.unexpected();
        }
      prop.key = key2, type !== 137 && (prop.computed = !1);
    }
  }
  initFunction(node, isAsync) {
    node.id = null, node.generator = !1, node.async = isAsync;
  }
  parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope = !1) {
    this.initFunction(node, isAsync), node.generator = isGenerator, this.scope.enter(530 | (inClassScope ? 576 : 0) | (allowDirectSuper ? 32 : 0)), this.prodParam.enter(functionFlags(isAsync, node.generator)), this.parseFunctionParams(node, isConstructor);
    let finishedNode = this.parseFunctionBodyAndFinish(node, type, !0);
    return this.prodParam.exit(), this.scope.exit(), finishedNode;
  }
  parseArrayLike(close, refExpressionErrors) {
    let node = this.startNode();
    return this.next(), node.elements = this.parseExprList(close, !0, refExpressionErrors, node), this.finishNode(node, "ArrayExpression");
  }
  parseArrowExpression(node, params, isAsync, trailingCommaLoc) {
    this.scope.enter(518);
    let flags = functionFlags(isAsync, !1), hasBlockBody = this.match(2);
    return hasBlockBody || (flags |= this.prodParam.currentFlags() & 24), this.prodParam.enter(flags), this.initFunction(node, isAsync), params && this.setArrowFunctionParameters(node, params, trailingCommaLoc), this.parseFunctionBody(node, !0), hasBlockBody && (this.state.regExpAllowedAt = this.state.lastTokEndLoc.index), this.prodParam.exit(), this.scope.exit(), this.finishNode(node, "ArrowFunctionExpression");
  }
  setArrowFunctionParameters(node, params, trailingCommaLoc) {
    this.toAssignableList(params, trailingCommaLoc, !1), node.params = params;
  }
  parseFunctionBodyAndFinish(node, type, isMethod = !1) {
    return this.parseFunctionBody(node, !1, isMethod), this.finishNode(node, type);
  }
  parseFunctionBody(node, allowExpression, isMethod = !1) {
    let isExpression = allowExpression && !this.match(2);
    if (this.expressionScope.enter(sharedExpressionScope), isExpression)
      node.body = this.parseMaybeAssign(), this.checkParams(node, !1, allowExpression, !1);
    else {
      let oldStrict = this.state.strict, oldLabels = this.state.labels.length ? this.state.labels : null;
      if (oldLabels && (this.state.labels = []), this.prodParam.enter(this.prodParam.currentFlags() | 4), this.match(2)) {
        let body = this.startNode();
        this.state.strictErrors.clear(), this.next();
        let hasStrictModeDirective = this.parseBlockBody(body, !0, !1, 4), nonSimple = !this.isSimpleParamList(node.params);
        hasStrictModeDirective && nonSimple && this.raise(Errors.IllegalLanguageModeDirective, (node.kind === "method" || node.kind === "constructor") && node.key ? this.optionFlags & 256 ? node.key.loc.end : node.key : node);
        let strictModeChanged = !oldStrict && this.state.strict;
        this.checkParams(node, !this.state.strict && !allowExpression && !isMethod && !nonSimple, allowExpression, strictModeChanged), node.id && this.checkStrictBindReservedWord(node.id, 65, strictModeChanged), oldStrict || this.setStrict(!1), this.next(), node.body = this.finishNode(body, "BlockStatement");
      } else
        node.body = this.parseBlock(!1);
      this.prodParam.exit(), oldLabels && (this.state.labels = oldLabels);
    }
    this.expressionScope.exit();
  }
  isSimpleParameter(node) {
    return node.type === "Identifier";
  }
  isSimpleParamList(params) {
    for (let i = 0, len = params.length; i < len; i++)
      if (!this.isSimpleParameter(params[i])) return !1;
    return !0;
  }
  checkParams(node, allowDuplicates, isArrowFunction, strictModeChanged = !0) {
    let {
      params
    } = node;
    if (params.length === 0) return;
    let checkClashes = !allowDuplicates && (params.length > 1 || !this.isSimpleParameter(params[0])) ? /* @__PURE__ */ new Set() : void 0, formalParameters;
    for (let param of params)
      param.type === "Identifier" ? this.checkIdentifier(param, 5, strictModeChanged, checkClashes) : this.checkLVal(param, formalParameters ??= {
        type: "FormalParameters"
      }, 5, checkClashes, strictModeChanged);
  }
  parseExprList(close, allowEmpty, refExpressionErrors, nodeForExtra) {
    let elts = [], first = !0;
    for (; !this.eat(close); ) {
      if (first)
        first = !1;
      else if (this.expect(8), this.match(close)) {
        nodeForExtra && this.addTrailingCommaExtraToNode(nodeForExtra), this.next();
        break;
      }
      let elt = this.parseExprListItem(close, allowEmpty, refExpressionErrors);
      (elt !== null || allowEmpty) && elts.push(elt);
    }
    return elts;
  }
  parseExprListItem(close, allowEmpty, refExpressionErrors, allowPlaceholder) {
    let elt;
    if (this.match(8))
      allowEmpty || this.raise(Errors.UnexpectedToken, this.state.curPosition(), {
        unexpected: ","
      }), elt = null;
    else if (this.match(17)) {
      let spreadNodeStartLoc = this.state.startLoc;
      elt = this.parseParenItem(this.parseSpread(refExpressionErrors), spreadNodeStartLoc);
    } else if (this.match(13)) {
      this.expectPlugin("partialApplication"), allowPlaceholder || this.raise(Errors.UnexpectedArgumentPlaceholder, this.state.startLoc);
      let node = this.startNode();
      this.next(), elt = this.finishNode(node, "ArgumentPlaceholder");
    } else
      elt = this.parseMaybeAssignAllowInOrVoidPattern(close, refExpressionErrors, !0);
    return elt;
  }
  parseIdentifier(liberal) {
    let node = this.startNode(), name2 = this.parseIdentifierName(liberal);
    return this.createIdentifier(node, name2);
  }
  createIdentifier(node, name2) {
    return node.name = name2, this.optionFlags & 256 && (node.loc.identifierName = name2), this.finishNode(node, "Identifier");
  }
  createIdentifierAt(node, name2, endLoc) {
    return node.name = name2, this.optionFlags & 256 && (node.loc.identifierName = name2), this.finishNodeAt(node, "Identifier", endLoc);
  }
  parseIdentifierName(liberal) {
    let name2, {
      start,
      type
    } = this.state;
    tokenIsKeywordOrIdentifier(type) ? name2 = this.state.value : this.unexpected();
    let tokenIsKeyword2 = tokenKeywordOrIdentifierIsKeyword(type);
    return liberal ? tokenIsKeyword2 && this.replaceToken(131) : (this.setLoc(this.state.startLoc), this.checkReservedWord(name2, this.sourceToOffsetPos(start), tokenIsKeyword2, !1)), this.next(), name2;
  }
  checkReservedWord(word, startLoc, checkKeywords, isBinding) {
    if (word.length > 10 || !canBeReservedWord(word))
      return;
    if (checkKeywords && isKeyword(word)) {
      this.raise(Errors.UnexpectedKeyword, startLoc, {
        keyword: word
      });
      return;
    }
    if ((this.state.strict ? isBinding ? isStrictBindReservedWord : isStrictReservedWord : isReservedWord)(word, this.inModule)) {
      this.raise(Errors.UnexpectedReservedWord, startLoc, {
        reservedWord: word
      });
      return;
    } else if (word === "yield") {
      if (this.prodParam.hasYield) {
        this.raise(Errors.YieldBindingIdentifier, startLoc);
        return;
      }
    } else if (word === "await") {
      if (this.prodParam.hasAwait) {
        this.raise(Errors.AwaitBindingIdentifier, startLoc);
        return;
      }
      if (this.scope.inStaticBlock) {
        this.raise(Errors.AwaitBindingIdentifierInStaticBlock, startLoc);
        return;
      }
      this.expressionScope.recordAsyncArrowParametersError(startLoc);
    } else if (word === "arguments" && this.scope.inClassAndNotInNonArrowFunction) {
      this.raise(Errors.ArgumentsInClass, startLoc);
      return;
    }
  }
  recordAwaitIfAllowed(unambiguous = !1) {
    let isAwaitAllowed = this.prodParam.hasAwait;
    return isAwaitAllowed && this.prodParam.allowsTopLevelAwait && (this.state.hasTopLevelAwait = !0, unambiguous && !(this.optionFlags & 1) && (this.sawUnambiguousESM = !0)), isAwaitAllowed;
  }
  parseAwait(startLoc, soloAwait) {
    let startIndex = startLoc.index, node = this.startNodeAt(startLoc);
    return this.expressionScope.recordParameterInitializerError(Errors.AwaitExpressionFormalParameter, startIndex), this.eat(51) && this.raise(Errors.ObsoleteAwaitStar, startLoc), this.prodParam.allowsTopLevelAwait && !(this.optionFlags & 1) && (this.isAmbiguousPrefixOrIdentifier() ? this.ambiguousScriptDifferentAst = !0 : this.sawUnambiguousESM = !0), soloAwait || (this.state.canStartArrow = !1, node.argument = this.parseMaybeUnary(null, !0)), this.finishNode(node, "AwaitExpression");
  }
  isAmbiguousPrefixOrIdentifier() {
    if (this.hasPrecedingLineBreak()) return !0;
    let {
      type
    } = this.state;
    return type === 49 || type === 6 || type === 0 || tokenIsTemplate(type) || type === 99 && !this.state.containsEsc || type === 136 || type === 52 || this.hasPlugin("v8intrinsic") && type === 50;
  }
  parseYield(startLoc) {
    let node = this.startNodeAt(startLoc);
    this.expressionScope.recordParameterInitializerError(Errors.YieldInParameter, startLoc.index);
    let delegating = !1, argument = null;
    if (!this.hasPrecedingLineBreak())
      switch (delegating = this.eat(51), this.state.type) {
        case 9:
        case 138:
        case 4:
        case 7:
        case 1:
        case 5:
        case 10:
        case 8:
          if (!delegating) break;
        case 54:
          if (this.options.annexB && !delegating) break;
        default:
          argument = this.parseMaybeAssign();
      }
    return argument || (this.state.regExpAllowedAt = this.state.lastTokEndLoc.index), node.delegate = delegating, node.argument = argument, this.finishNode(node, "YieldExpression");
  }
  parseImportCall(node) {
    this.expect(6);
    let args = this.parseCallExpressionArguments();
    if (this.toReferencedList(args), args.length === 0 || args.length > 2)
      this.raise(Errors.ImportCallArity, node, node);
    else
      for (let arg of args)
        arg.type === "SpreadElement" && this.raise(Errors.ImportCallSpreadArgument, arg, node);
    return node.source = args[0], node.options = args[1] ?? null, this.finishNode(node, "ImportExpression");
  }
  withTopicBindingContext(callback) {
    let oldInHackPipelineBody = this.state.inHackPipelineBody;
    this.state.inHackPipelineBody = !0;
    let oldSeenTopicReference = this.state.seenTopicReference;
    this.state.seenTopicReference = !1;
    try {
      return callback();
    } finally {
      this.state.inHackPipelineBody = oldInHackPipelineBody, this.state.seenTopicReference = oldSeenTopicReference;
    }
  }
  enterAllowIn() {
    let flags = this.prodParam.currentFlags();
    return 24 & ~flags ? (this.prodParam.enter(flags | 8 | 16), !0) : !1;
  }
  enterDisallowIn() {
    let flags = this.prodParam.currentFlags(), prodParamToClear = 8 & flags, prodParamToSet = 16 & ~flags;
    return prodParamToClear || prodParamToSet ? (this.prodParam.enter(flags & -9 | 16), !0) : !1;
  }
  registerTopicReference() {
    this.state.seenTopicReference = !0;
  }
  topicReferenceIsAllowedInCurrentContext() {
    return this.state.inHackPipelineBody;
  }
  topicReferenceWasUsedInCurrentContext() {
    return this.state.seenTopicReference;
  }
  parseFSharpPipelineBody(prec) {
    let startLoc = this.state.startLoc;
    this.prodParam.enter(this.prodParam.currentFlags() & -17);
    let ret;
    if (this.isContextual(93) && this.recordAwaitIfAllowed()) {
      this.next(), ret = this.parseAwait(startLoc, !0);
      let nextOp = this.state.type;
      nextOp !== 35 && this.isBinaryOperator(nextOp) && this.raise(Errors.PipelineUnparenthesized, startLoc);
    } else
      this.state.canStartArrow = !0, ret = this.parseExprOp(this.parseMaybeUnaryOrPrivate(), startLoc, prec);
    return this.prodParam.exit(), ret;
  }
  parseModuleExpression() {
    this.expectPlugin("moduleBlocks");
    let node = this.startNode();
    this.next(), this.match(2) || this.unexpected(null, 2);
    let program = this.startNodeAt(this.state.endLoc);
    this.next();
    let revertScopes = this.initializeScopes(!0);
    this.enterInitialScopes();
    let outerSawUnambiguousESM = this.sawUnambiguousESM;
    try {
      node.body = this.parseProgram(program, 4, "module");
    } finally {
      this.sawUnambiguousESM = outerSawUnambiguousESM, revertScopes();
    }
    return this.finishNode(node, "ModuleExpression");
  }
  parseVoidPattern(refExpressionErrors) {
    this.expectPlugin("discardBinding");
    let node = this.startNode();
    return refExpressionErrors != null && (refExpressionErrors.voidPatternLoc = this.state.startLoc), this.next(), this.finishNode(node, "VoidPattern");
  }
  parseMaybeAssignAllowInOrVoidPattern(close, refExpressionErrors, isParenItem) {
    if (refExpressionErrors != null && this.match(84)) {
      let nextCode = this.lookaheadCharCode();
      if (nextCode === 44 || nextCode === (close === 1 ? 93 : close === 4 ? 125 : 41) || nextCode === 61)
        return this.parseMaybeDefault(this.state.startLoc, this.parseVoidPattern(refExpressionErrors));
    }
    return this.parseMaybeAssignAllowIn(refExpressionErrors, isParenItem);
  }
  parsePropertyNamePrefixOperator(prop) {
  }
}, loopLabel = {
  kind: 1
}, switchLabel = {
  kind: 2
}, loneSurrogate = /[\uD800-\uDFFF]/u, keywordRelationalOperator = /in(?:stanceof)?/y, keywordLikeWord = /[a-z]{2,10}/y;
function createExportedTokens(tokens) {
  for (let i = 0; i < tokens.length; i++) {
    let token = tokens[i], {
      type
    } = token;
    typeof type == "number" && (token.type = getExportedToken(type));
  }
  return tokens;
}
var StatementParser = class extends ExpressionParser {
  parseTopLevel(file, program) {
    return file.program = this.parseProgram(program, 138, this.options.sourceType === "module" ? "module" : "script"), file.comments = this.comments, this.optionFlags & 512 && (file.tokens = createExportedTokens(this.tokens)), this.finishNode(file, "File");
  }
  parseProgram(program, end, sourceType) {
    program.sourceType = sourceType, program.interpreter = this.parseInterpreterDirective();
    let oldStrict = this.state.strict;
    if (this.parseBlockBody(program, !0, !0, end), oldStrict || this.setStrict(!1), this.next(), this.inModule) {
      if (!(this.optionFlags & 64) && this.scope.undefinedExports.size > 0)
        for (let [localName, at] of Array.from(this.scope.undefinedExports))
          this.raise(Errors.ModuleExportUndefined, at, {
            localName
          });
      this.addExtra(program, "topLevelAwait", this.state.hasTopLevelAwait);
    }
    let finishedProgram;
    return end === 138 ? finishedProgram = this.finishNode(program, "Program") : finishedProgram = this.finishNodeAt(program, "Program", createPositionWithColumnOffset(this.state.startLoc, -1)), finishedProgram;
  }
  stmtToDirective(stmt) {
    let directive = this.castNodeTo(stmt, "Directive"), directiveLiteral = this.castNodeTo(stmt.expression, "DirectiveLiteral"), expressionValue = directiveLiteral.value, raw = this.input.slice(this.offsetToSourcePos(directiveLiteral.start), this.offsetToSourcePos(directiveLiteral.end)), val = directiveLiteral.value = raw.slice(1, -1);
    return this.addExtra(directiveLiteral, "raw", raw), this.addExtra(directiveLiteral, "rawValue", val), this.addExtra(directiveLiteral, "expressionValue", expressionValue), directive.value = directiveLiteral, delete stmt.expression, directive;
  }
  parseInterpreterDirective() {
    if (!this.match(24))
      return null;
    let node = this.startNode();
    return node.value = this.state.value, this.next(), this.finishNode(node, "InterpreterDirective");
  }
  isLet() {
    return this.isContextual(97) ? this.hasFollowingBindingAtom() : !1;
  }
  isUsing() {
    return this.isContextual(106) ? this.nextTokenIsIdentifierOnSameLine() : !1;
  }
  isForUsing() {
    if (!this.isContextual(106))
      return !1;
    let next = this.nextTokenInLineStart(), nextCh = this.codePointAtPos(next);
    if (this.isUnparsedContextual(next, "of")) {
      let nextCharAfterOf = this.lookaheadCharCodeSince(next + 2);
      if (nextCharAfterOf !== 61 && nextCharAfterOf !== 58 && nextCharAfterOf !== 59)
        return !1;
    }
    return !!(this.chStartsBindingIdentifier(nextCh, next) || this.isUnparsedContextual(next, "void"));
  }
  nextTokenIsIdentifierOnSameLine() {
    let next = this.nextTokenInLineStart(), nextCh = this.codePointAtPos(next);
    return this.chStartsBindingIdentifier(nextCh, next);
  }
  isAwaitUsing() {
    if (!this.isContextual(93))
      return !1;
    let next = this.nextTokenInLineStart();
    if (this.isUnparsedContextual(next, "using")) {
      next = this.nextTokenInLineStartSince(next + 5);
      let nextCh = this.codePointAtPos(next);
      if (this.chStartsBindingIdentifier(nextCh, next))
        return !0;
    }
    return !1;
  }
  chStartsBindingIdentifier(ch, pos) {
    if (isIdentifierStart(ch)) {
      if (keywordRelationalOperator.lastIndex = pos, keywordRelationalOperator.test(this.input)) {
        let endCh = this.codePointAtPos(keywordRelationalOperator.lastIndex);
        if (!isIdentifierChar(endCh) && endCh !== 92)
          return !1;
      }
      return !0;
    } else return ch === 92;
  }
  isReservedWordOnNewLineAfterLet(pos) {
    if (!hasNewLine(this.input, this.state.end, pos) || (keywordLikeWord.lastIndex = pos, !keywordLikeWord.test(this.input)))
      return !1;
    let end = keywordLikeWord.lastIndex, endCh = this.codePointAtPos(end);
    if (isIdentifierChar(endCh) || endCh === 92)
      return !1;
    let word = this.input.slice(pos, end);
    return isKeyword(word) || isReservedWord(word, !1);
  }
  chStartsBindingPattern(ch) {
    return ch === 91 || ch === 123;
  }
  hasFollowingBindingAtom() {
    let next = this.nextTokenStart(), nextCh = this.codePointAtPos(next);
    return this.chStartsBindingPattern(nextCh) || this.chStartsBindingIdentifier(nextCh, next);
  }
  hasInLineFollowingBindingIdentifierOrBrace() {
    let next = this.nextTokenInLineStart(), nextCh = this.codePointAtPos(next);
    return nextCh === 123 || this.chStartsBindingIdentifier(nextCh, next);
  }
  recordUsingIfAllowed() {
    return this.scope.inTopLevel ? (this.sawUnambiguousESM = !0, this.scope.inModule) : !this.scope.inBareCaseStatement;
  }
  parseModuleItem() {
    return this.parseStatementLike(15);
  }
  parseStatementListItem() {
    return this.parseStatementLike(6 | (!this.options.annexB || this.state.strict ? 0 : 8));
  }
  parseStatementOrSloppyAnnexBFunctionDeclaration(allowLabeledFunction = !1) {
    let flags = 0;
    return this.options.annexB && !this.state.strict && (flags |= 4, allowLabeledFunction && (flags |= 8)), this.parseStatementLike(flags);
  }
  parseStatement() {
    return this.parseStatementLike(0);
  }
  parseStatementLike(flags) {
    let decorators = null;
    return this.match(22) && (decorators = this.parseDecorators(!0)), this.parseStatementContent(flags, decorators);
  }
  parseStatementContent(flags, decorators) {
    let startType = this.state.type, node = this.startNode(), allowDeclaration = !!(flags & 2), allowFunctionDeclaration = !!(flags & 4), topLevel = flags & 1;
    switch (startType) {
      case 56:
        return this.parseBreakContinueStatement(node, !0);
      case 59:
        return this.parseBreakContinueStatement(node, !1);
      case 60:
        return this.parseDebuggerStatement(node);
      case 86:
        return this.parseDoWhileStatement(node);
      case 87:
        return this.parseForStatement(node);
      case 64:
        if (this.lookaheadCharCode() === 46) break;
        return allowFunctionDeclaration || this.raise(this.state.strict ? Errors.StrictFunction : this.options.annexB ? Errors.SloppyFunctionAnnexB : Errors.SloppyFunction, this.state.startLoc), this.parseFunctionStatement(node, !1, flags);
      case 76:
        return allowDeclaration || this.unexpected(), this.parseClass(this.maybeTakeDecorators(decorators, node), !0);
      case 104:
        if (!this.state.containsEsc && this.nextTokenIsIdentifierOnSameLine())
          return this.expectPlugin("structs"), allowDeclaration || this.unexpected(), this.parseStructDeclaration(node, !1);
        break;
      case 65:
        return this.parseIfStatement(node);
      case 66:
        return this.parseReturnStatement(node);
      case 67:
        return this.parseSwitchStatement(node);
      case 68:
        return this.parseThrowStatement(node);
      case 69:
        return this.parseTryStatement(node);
      case 93:
        if (this.isAwaitUsing())
          return this.recordUsingIfAllowed() ? allowDeclaration ? this.recordAwaitIfAllowed(!0) || this.raise(Errors.AwaitUsingNotInAsyncContext, node) : this.raise(Errors.UnexpectedLexicalDeclaration, node) : this.raise(Errors.UnexpectedUsingDeclaration, node), this.next(), this.parseVarStatement(node, "await using");
        break;
      case 106:
        if (this.state.containsEsc || !this.hasInLineFollowingBindingIdentifierOrBrace())
          break;
        return this.recordUsingIfAllowed() ? allowDeclaration || this.raise(Errors.UnexpectedLexicalDeclaration, this.state.startLoc) : this.raise(Errors.UnexpectedUsingDeclaration, this.state.startLoc), this.parseVarStatement(node, "using");
      case 97: {
        if (this.state.containsEsc)
          break;
        let next = this.nextTokenStart(), nextCh = this.codePointAtPos(next);
        if (nextCh !== 91 && (!allowDeclaration && this.hasFollowingLineBreak() || !this.chStartsBindingIdentifier(nextCh, next) && nextCh !== 123 || this.isReservedWordOnNewLineAfterLet(next)))
          break;
      }
      case 71:
        allowDeclaration || this.raise(Errors.UnexpectedLexicalDeclaration, this.state.startLoc);
      case 70: {
        let kind2 = this.state.value;
        return this.parseVarStatement(node, kind2);
      }
      case 88:
        return this.parseWhileStatement(node);
      case 72:
        return this.parseWithStatement(node);
      case 2:
        return this.parseBlock();
      case 9:
        return this.parseEmptyStatement(node);
      case 79: {
        let nextTokenCharCode = this.lookaheadCharCode();
        if (nextTokenCharCode === 40 || nextTokenCharCode === 46)
          break;
      }
      case 78: {
        !(this.optionFlags & 8) && !topLevel && this.raise(Errors.UnexpectedImportExport, this.state.startLoc), this.next();
        let result;
        return startType === 79 ? result = this.parseImport(node) : result = this.parseExport(node, decorators), this.assertModuleNodeAllowed(result), result;
      }
      default:
        if (this.isAsyncFunction())
          return allowDeclaration || this.raise(Errors.AsyncFunctionInSingleStatementContext, this.state.startLoc), this.next(), this.parseFunctionStatement(node, !0, flags);
    }
    let maybeName = this.state.value;
    if (startType === 89 && this.lookahead().type === 10) {
      let label = this.parseIdentifier(!0);
      return this.next(), this.parseLabeledStatement(node, maybeName, label, flags);
    }
    let expr = this.parseExpression();
    return tokenIsIdentifier(startType) && expr.type === "Identifier" && this.eat(10) ? this.parseLabeledStatement(node, maybeName, expr, flags) : this.parseExpressionStatement(node, expr, flags);
  }
  assertModuleNodeAllowed(node) {
    !(this.optionFlags & 8) && !this.inModule && this.raise(Errors.ImportOutsideModule, node);
  }
  maybeTakeDecorators(maybeDecorators, classNode, exportNode) {
    return maybeDecorators && (classNode.decorators?.length ? (this.raise(Errors.DecoratorsBeforeAfterExport, classNode.decorators[0]), classNode.decorators.unshift(...maybeDecorators)) : classNode.decorators = maybeDecorators, this.resetStartLocationFromNode(classNode, maybeDecorators[0]), exportNode && this.resetStartLocationFromNode(exportNode, classNode)), classNode;
  }
  canHaveLeadingDecorator() {
    return this.match(76);
  }
  parseDecorators(allowExport) {
    let decorators = [];
    do
      decorators.push(this.parseDecorator());
    while (this.match(22));
    if (this.match(78))
      allowExport || this.unexpected();
    else if (!this.canHaveLeadingDecorator())
      throw this.raise(Errors.UnexpectedLeadingDecorator, this.state.startLoc);
    return decorators;
  }
  parseDecorator() {
    this.expectOnePlugin(["decorators", "decorators-legacy"]);
    let node = this.startNode();
    if (this.next(), this.hasPlugin("decorators")) {
      let startLoc = this.state.startLoc, expr;
      if (this.match(6)) {
        let startLoc2 = this.state.startLoc;
        this.next(), expr = this.parseExpression(), this.expect(7), expr = this.wrapParenthesis(startLoc2, expr);
        let paramsStartLoc = this.state.startLoc;
        node.expression = this.parseMaybeDecoratorArguments(expr, startLoc2), node.expression !== expr && this.raise(Errors.DecoratorArgumentsOutsideParentheses, paramsStartLoc);
      } else {
        for (expr = this.parseIdentifier(!1); this.eat(12); ) {
          let node2 = this.startNodeAt(startLoc);
          node2.object = expr, this.match(137) ? (this.classScope.usePrivateName(this.state.value, this.state.startLoc), node2.property = this.parsePrivateName()) : node2.property = this.parseIdentifier(!0), node2.computed = !1, expr = this.finishNode(node2, "MemberExpression");
        }
        node.expression = this.parseMaybeDecoratorArguments(expr, startLoc);
      }
    } else
      this.state.canStartArrow = !1, node.expression = this.parseExprSubscripts();
    return this.finishNode(node, "Decorator");
  }
  parseMaybeDecoratorArguments(expr, startLoc) {
    if (this.eat(6)) {
      let node = this.startNodeAt(startLoc);
      return node.callee = expr, node.arguments = this.parseCallExpressionArguments(), this.toReferencedList(node.arguments), this.finishNode(node, "CallExpression");
    }
    return expr;
  }
  parseBreakContinueStatement(node, isBreak) {
    return this.next(), this.isLineTerminator() ? node.label = null : (node.label = this.parseIdentifier(this.match(89)), this.semicolon()), this.verifyBreakContinue(node, isBreak), this.finishNode(node, isBreak ? "BreakStatement" : "ContinueStatement");
  }
  verifyBreakContinue(node, isBreak) {
    let i;
    for (i = 0; i < this.state.labels.length; ++i) {
      let lab = this.state.labels[i];
      if ((node.label == null || lab.name === node.label.name) && (lab.kind != null && (isBreak || lab.kind === 1) || node.label && isBreak))
        break;
    }
    if (i === this.state.labels.length) {
      let type = isBreak ? "BreakStatement" : "ContinueStatement";
      this.raise(Errors.IllegalBreakContinue, node, {
        type
      });
    }
  }
  parseDebuggerStatement(node) {
    return this.next(), this.semicolon(), this.finishNode(node, "DebuggerStatement");
  }
  parseHeaderExpression() {
    this.expect(6);
    let val = this.parseExpression();
    return this.expect(7), val;
  }
  parseDoWhileStatement(node) {
    return this.next(), this.state.labels.push(loopLabel), node.body = this.parseStatement(), this.state.labels.pop(), this.expect(88), node.test = this.parseHeaderExpression(), this.eat(9), this.finishNode(node, "DoWhileStatement");
  }
  parseForStatement(node) {
    this.next(), this.state.labels.push(loopLabel);
    let awaitAt = null;
    if (this.isContextual(93) && this.recordAwaitIfAllowed(!0) && (awaitAt = this.state.startLoc, this.next()), this.scope.enter(0), this.expect(6), this.match(9))
      return awaitAt !== null && this.unexpected(awaitAt), this.parseFor(node, null);
    let startsWithLet = this.isContextual(97);
    {
      let startsWithAwaitUsing = this.isAwaitUsing(), starsWithUsingDeclaration = startsWithAwaitUsing || this.isForUsing(), isLetOrUsing = startsWithLet && this.hasFollowingBindingAtom() || starsWithUsingDeclaration;
      if (this.match(70) || this.match(71) || isLetOrUsing) {
        let initNode = this.startNode(), kind2;
        startsWithAwaitUsing ? (kind2 = "await using", this.recordAwaitIfAllowed(!0) || this.raise(Errors.AwaitUsingNotInAsyncContext, this.state.startLoc), this.next()) : kind2 = this.state.value, this.next(), this.parseVar(initNode, !0, kind2);
        let init2 = this.finishNode(initNode, "VariableDeclaration"), isForIn = this.match(54);
        return isForIn && starsWithUsingDeclaration && this.raise(Errors.ForInUsing, init2), (isForIn || this.isContextual(99)) && init2.declarations.length === 1 ? this.parseForX(node, init2, awaitAt) : (awaitAt !== null && this.unexpected(awaitAt), this.parseFor(node, init2));
      }
    }
    let startsWithAsync = this.isContextual(92), refExpressionErrors = new ExpressionErrors(), init = this.parseExpression(!0, refExpressionErrors), isForOf = this.isContextual(99);
    if (isForOf && (startsWithLet && this.raise(Errors.ForOfLet, init), awaitAt === null && startsWithAsync && init.type === "Identifier" && this.raise(Errors.ForOfAsync, init)), isForOf || this.match(54)) {
      this.checkDestructuringPrivate(refExpressionErrors), this.toAssignable(init, !0);
      let type = isForOf ? "ForOfStatement" : "ForInStatement";
      return this.checkLVal(init, {
        type
      }), this.parseForX(node, init, awaitAt);
    } else
      this.checkExpressionErrors(refExpressionErrors, !0);
    return awaitAt !== null && this.unexpected(awaitAt), this.parseFor(node, init);
  }
  parseFunctionStatement(node, isAsync, statementFlags) {
    this.next();
    let flags = 1 | (isAsync ? 8 : 0);
    return !(statementFlags & 2) && statementFlags & 4 && (flags |= 16, statementFlags & 8 || (flags |= 2)), this.parseFunction(node, flags);
  }
  parseIfStatement(node) {
    return this.next(), node.test = this.parseHeaderExpression(), node.consequent = this.parseStatementOrSloppyAnnexBFunctionDeclaration(), node.alternate = this.eat(62) ? this.parseStatementOrSloppyAnnexBFunctionDeclaration() : null, this.finishNode(node, "IfStatement");
  }
  parseReturnStatement(node) {
    return this.prodParam.hasReturn || this.raise(Errors.IllegalReturn, this.state.startLoc), this.next(), this.isLineTerminator() ? node.argument = null : (node.argument = this.parseExpression(), this.semicolon()), this.finishNode(node, "ReturnStatement");
  }
  parseSwitchStatement(node) {
    this.next(), node.discriminant = this.parseHeaderExpression();
    let cases = node.cases = [];
    this.expect(2), this.state.labels.push(switchLabel), this.scope.enter(256);
    let cur;
    for (let sawDefault; !this.match(4); )
      if (this.match(57) || this.match(61)) {
        let isCase = this.match(57);
        cur && this.finishNode(cur, "SwitchCase"), cases.push(cur = this.startNode()), cur.consequent = [], this.next(), isCase ? cur.test = this.parseExpression() : (sawDefault && this.raise(Errors.MultipleDefaultsInSwitch, this.state.lastTokStartLoc), sawDefault = !0, cur.test = null), this.expect(10);
      } else
        cur ? cur.consequent.push(this.parseStatementListItem()) : this.unexpected();
    return this.scope.exit(), cur && this.finishNode(cur, "SwitchCase"), this.next(), this.state.labels.pop(), this.finishNode(node, "SwitchStatement");
  }
  parseThrowStatement(node) {
    return this.next(), this.hasPrecedingLineBreak() && this.raise(Errors.NewlineAfterThrow, this.state.lastTokEndLoc), node.argument = this.parseExpression(), this.semicolon(), this.finishNode(node, "ThrowStatement");
  }
  parseCatchClauseParam() {
    let param = this.parseBindingAtom();
    return this.scope.enter(this.options.annexB && param.type === "Identifier" ? 8 : 0), this.checkLVal(param, {
      type: "CatchClause"
    }, 9), param;
  }
  parseTryStatement(node) {
    if (this.next(), node.block = this.parseBlock(), node.handler = null, this.match(58)) {
      let clause = this.startNode();
      this.next(), this.match(6) ? (this.expect(6), clause.param = this.parseCatchClauseParam(), this.expect(7)) : (clause.param = null, this.scope.enter(0)), clause.body = this.parseBlock(!1), this.scope.exit(), node.handler = this.finishNode(clause, "CatchClause");
    }
    return node.finalizer = this.eat(63) ? this.parseBlock() : null, !node.handler && !node.finalizer && this.raise(Errors.NoCatchOrFinally, node), this.finishNode(node, "TryStatement");
  }
  parseVarStatement(node, kind2, allowMissingInitializer = !1) {
    return this.next(), this.parseVar(node, !1, kind2, allowMissingInitializer), this.semicolon(), this.finishNode(node, "VariableDeclaration");
  }
  parseWhileStatement(node) {
    return this.next(), node.test = this.parseHeaderExpression(), this.state.labels.push(loopLabel), node.body = this.parseStatement(), this.state.labels.pop(), this.finishNode(node, "WhileStatement");
  }
  parseWithStatement(node) {
    return this.state.strict && this.raise(Errors.StrictWith, this.state.startLoc), this.next(), node.object = this.parseHeaderExpression(), node.body = this.parseStatement(), this.finishNode(node, "WithStatement");
  }
  parseEmptyStatement(node) {
    return this.next(), this.finishNode(node, "EmptyStatement");
  }
  parseLabeledStatement(node, maybeName, expr, flags) {
    for (let label of this.state.labels)
      if (label.name === maybeName) {
        this.raise(Errors.LabelRedeclaration, expr, {
          labelName: maybeName
        });
        break;
      }
    let kind2 = tokenIsLoop(this.state.type) ? 1 : this.match(67) ? 2 : null;
    for (let i = this.state.labels.length - 1; i >= 0; i--) {
      let label = this.state.labels[i];
      if (label.statementStart === node.start)
        label.statementStart = this.sourceToOffsetPos(this.state.start), label.kind = kind2;
      else
        break;
    }
    return this.state.labels.push({
      name: maybeName,
      kind: kind2,
      statementStart: this.sourceToOffsetPos(this.state.start)
    }), node.body = flags & 8 ? this.parseStatementOrSloppyAnnexBFunctionDeclaration(!0) : this.parseStatement(), this.state.labels.pop(), node.label = expr, this.finishNode(node, "LabeledStatement");
  }
  parseExpressionStatement(node, expr, _flags) {
    return node.expression = expr, this.semicolon(), this.finishNode(node, "ExpressionStatement");
  }
  parseBlock(createNewLexicalScope = !0) {
    let node = this.startNode();
    return this.expect(2), createNewLexicalScope && this.scope.enter(0), this.parseBlockBody(node, !1, !1, 4), this.next(), createNewLexicalScope && this.scope.exit(), this.finishNode(node, "BlockStatement");
  }
  isValidDirective(stmt) {
    return stmt.type === "ExpressionStatement" && stmt.expression.type === "StringLiteral" && !stmt.expression.extra.parenthesized;
  }
  parseBlockBody(node, allowDirectives, topLevel, end) {
    let body = node.body = [], directives = node.directives = [];
    return this.parseBlockOrModuleBlockBody(body, allowDirectives ? directives : void 0, topLevel, end);
  }
  parseBlockOrModuleBlockBody(body, directives, topLevel, end) {
    let hasStrictModeDirective = !1, parsedNonDirective = !1;
    for (; !this.match(end); ) {
      let stmt = topLevel ? this.parseModuleItem() : this.parseStatementListItem();
      if (directives && !parsedNonDirective) {
        if (this.isValidDirective(stmt)) {
          let directive = this.stmtToDirective(stmt);
          directives.push(directive), !hasStrictModeDirective && directive.value.value === "use strict" && (hasStrictModeDirective = !0, this.setStrict(!0));
          continue;
        }
        parsedNonDirective = !0, this.state.strictErrors.clear();
      }
      body.push(stmt);
    }
    return hasStrictModeDirective;
  }
  parseFor(node, init) {
    return node.init = init, this.semicolon(!1), node.test = this.match(9) ? null : this.parseExpression(), this.semicolon(!1), node.update = this.match(7) ? null : this.parseExpression(), this.expect(7), node.body = this.parseStatement(), this.scope.exit(), this.state.labels.pop(), this.finishNode(node, "ForStatement");
  }
  parseForX(node, init, awaitAt) {
    let isForIn = this.match(54);
    return this.next(), isForIn ? awaitAt !== null && this.unexpected(awaitAt) : node.await = awaitAt !== null, init.type === "VariableDeclaration" && init.declarations[0].init != null && (!isForIn || !this.options.annexB || this.state.strict || init.kind !== "var" || init.declarations[0].id.type !== "Identifier") && this.raise(Errors.ForInOfLoopInitializer, init, {
      type: isForIn ? "ForInStatement" : "ForOfStatement"
    }), init.type === "AssignmentPattern" && this.raise(Errors.InvalidLhs, init, {
      ancestor: {
        type: "ForStatement"
      }
    }), node.left = init, node.right = isForIn ? this.parseExpression() : this.parseMaybeAssignAllowIn(), this.expect(7), node.body = this.parseStatement(), this.scope.exit(), this.state.labels.pop(), this.finishNode(node, isForIn ? "ForInStatement" : "ForOfStatement");
  }
  parseVar(node, isFor, kind2, allowMissingInitializer = !1) {
    let declarations = node.declarations = [];
    for (node.kind = kind2; ; ) {
      let decl = this.startNode();
      if (this.parseVarId(decl, kind2), decl.init = this.eat(25) ? isFor ? this.parseMaybeAssignDisallowIn() : this.parseMaybeAssignAllowIn() : null, decl.init === null && !allowMissingInitializer && !(isFor && declarations.length === 0 && (this.match(54) || this.isContextual(99))) && (decl.id.type !== "Identifier" ? this.raise(Errors.DeclarationMissingInitializer, this.state.lastTokEndLoc, {
        kind: "destructuring"
      }) : (kind2 === "const" || kind2 === "using" || kind2 === "await using") && this.raise(Errors.DeclarationMissingInitializer, this.state.lastTokEndLoc, {
        kind: kind2
      })), declarations.push(this.finishNode(decl, "VariableDeclarator")), !this.eat(8)) break;
    }
    return node;
  }
  parseVarId(decl, kind2) {
    let id = this.parseBindingAtom();
    kind2 === "using" || kind2 === "await using" ? (id.type === "ArrayPattern" || id.type === "ObjectPattern") && this.raise(Errors.UsingDeclarationHasBindingPattern, id) : id.type === "VoidPattern" && this.raise(Errors.UnexpectedVoidPattern, id), this.checkLVal(id, {
      type: "VariableDeclarator"
    }, kind2 === "var" ? 5 : 8201), decl.id = id;
  }
  parseAsyncFunctionExpression(node) {
    return this.parseFunction(node, 8);
  }
  parseFunction(node, flags = 0) {
    let isDeclaration = !!(flags & 1), requireId = isDeclaration && !(flags & 4), isAsync = !!(flags & 8);
    return this.initFunction(node, isAsync), this.match(51) && (flags & 16 && this.raise(Errors.GeneratorInSingleStatementContext, this.state.startLoc), this.next(), node.generator = !0), isDeclaration && (node.id = this.parseFunctionId(requireId)), this.scope.enter(514), this.prodParam.enter(functionFlags(isAsync, node.generator)), !isDeclaration && tokenIsIdentifier(this.state.type) && (this.expressionScope.enter(sharedExpressionScope), node.id = this.parseFunctionId(), this.expressionScope.exit()), this.parseFunctionParams(node, !1), this.parseFunctionBodyAndFinish(node, isDeclaration ? "FunctionDeclaration" : "FunctionExpression"), this.prodParam.exit(), this.scope.exit(), isDeclaration && !(flags & 2) && this.registerFunctionStatementId(node), node;
  }
  parseFunctionId(requireId) {
    return requireId || tokenIsIdentifier(this.state.type) ? this.parseIdentifier() : null;
  }
  parseFunctionParams(node, isConstructor) {
    this.expect(6), this.expressionScope.enter(parameterDeclarationScope), node.params = this.parseBindingList(7, 41, 2 | (isConstructor ? 4 : 0)), this.expressionScope.exit();
  }
  registerFunctionStatementId(node) {
    node.id && this.scope.declareName(node.id.name, !this.options.annexB || this.state.strict || node.generator || node.async ? this.scope.treatFunctionsAsVar ? 5 : 8201 : 17, node.id.start);
  }
  parseClass(node, isStatement, optionalId) {
    this.next();
    let oldStrict = this.state.strict;
    return this.state.strict = !0, this.parseClassId(node, isStatement, optionalId), this.parseClassSuper(node), node.body = this.parseClassBody(!!node.superClass, oldStrict), this.finishNode(node, isStatement ? "ClassDeclaration" : "ClassExpression");
  }
  isClassProperty() {
    return this.match(25) || this.match(9) || this.match(4) || this.match(22) && this.hasPrecedingLineBreak();
  }
  isClassMethod() {
    return this.match(6);
  }
  nameIsConstructor(key2) {
    return key2.type === "Identifier" && key2.name === "constructor" || key2.type === "StringLiteral" && key2.value === "constructor";
  }
  isNonstaticConstructor(method) {
    return !method.computed && !method.static && this.nameIsConstructor(method.key);
  }
  parseClassBody(hadSuperClass, oldStrict) {
    this.classScope.enter();
    let state = {
      hadConstructor: !1,
      hadSuperClass
    }, decorators = [], classBody = this.startNode();
    for (classBody.body = [], this.expect(2); !this.match(4); ) {
      if (this.eat(9)) {
        if (decorators.length > 0)
          throw this.raise(Errors.DecoratorSemicolon, this.state.lastTokEndLoc);
        continue;
      }
      if (this.match(22)) {
        decorators.push(this.parseDecorator());
        continue;
      }
      let member2 = this.startNode();
      decorators.length && (member2.decorators = decorators, this.resetStartLocationFromNode(member2, decorators[0]), decorators = []), this.parseClassMember(classBody, member2, state);
    }
    if (this.state.strict = oldStrict, this.next(), decorators.length)
      throw this.raise(Errors.TrailingDecorator, this.state.startLoc);
    return this.classScope.exit(), this.finishNode(classBody, "ClassBody");
  }
  parseClassMemberFromModifier(classBody, member2) {
    let key2 = this.parseIdentifier(!0);
    if (this.isClassMethod()) {
      let method = member2;
      return method.kind = "method", method.computed = !1, method.key = key2, method.static = !1, this.pushClassMethod(classBody, method, !1, !1, !1, !1), !0;
    } else if (this.isClassProperty()) {
      let prop = member2;
      return prop.computed = !1, prop.key = key2, prop.static = !1, classBody.body.push(this.parseClassProperty(prop)), !0;
    }
    return this.resetPreviousNodeTrailingComments(key2), !1;
  }
  parseClassMember(classBody, member2, state) {
    let isStatic = this.isContextual(103);
    if (isStatic) {
      if (this.parseClassMemberFromModifier(classBody, member2))
        return;
      if (this.eat(2)) {
        this.parseClassStaticBlock(classBody, member2);
        return;
      }
    }
    this.parseClassMemberWithIsStatic(classBody, member2, state, isStatic);
  }
  parseClassMemberWithIsStatic(classBody, member2, state, isStatic) {
    let publicMethod = member2, privateMethod = member2, publicProp = member2, privateProp = member2, accessorProp = member2, method = publicMethod, publicMember = publicMethod;
    if (member2.static = isStatic, this.parsePropertyNamePrefixOperator(member2), this.eat(51)) {
      method.kind = "method";
      let isPrivateName = this.match(137);
      if (this.parseClassElementName(method), this.parsePostMemberNameModifiers(method), isPrivateName) {
        this.pushClassPrivateMethod(classBody, privateMethod, !0, !1);
        return;
      }
      this.isNonstaticConstructor(publicMethod) && this.raise(Errors.ConstructorIsGenerator, publicMethod.key), this.pushClassMethod(classBody, publicMethod, !0, !1, !1, !1);
      return;
    }
    let isContextual = !this.state.containsEsc && tokenIsIdentifier(this.state.type), key2 = this.parseClassElementName(member2), maybeContextualKw = isContextual ? key2.name : null, isPrivate = this.isPrivateName(key2), maybeQuestionTokenStartLoc = this.state.startLoc;
    if (this.parsePostMemberNameModifiers(publicMember), this.isClassMethod()) {
      if (method.kind = "method", isPrivate) {
        this.pushClassPrivateMethod(classBody, privateMethod, !1, !1);
        return;
      }
      let isConstructor = this.isNonstaticConstructor(publicMethod), allowsDirectSuper = !1;
      isConstructor && (publicMethod.kind = "constructor", publicMethod.decorators && publicMethod.decorators.length > 0 && this.raise(Errors.DecoratorConstructor, member2), state.hadConstructor && !this.hasPlugin("typescript") && this.raise(Errors.DuplicateConstructor, key2), isConstructor && this.hasPlugin("typescript") && member2.override && this.raise(Errors.OverrideOnConstructor, key2), state.hadConstructor = !0, allowsDirectSuper = state.hadSuperClass), this.pushClassMethod(classBody, publicMethod, !1, !1, isConstructor, allowsDirectSuper);
    } else if (this.isClassProperty())
      isPrivate ? this.pushClassPrivateProperty(classBody, privateProp) : this.pushClassProperty(classBody, publicProp);
    else if (maybeContextualKw === "async" && !this.isLineTerminator()) {
      this.resetPreviousNodeTrailingComments(key2);
      let isGenerator = this.eat(51);
      publicMember.optional && this.unexpected(maybeQuestionTokenStartLoc), method.kind = "method";
      let isPrivate2 = this.match(137);
      this.parseClassElementName(method), this.parsePostMemberNameModifiers(publicMember), isPrivate2 ? this.pushClassPrivateMethod(classBody, privateMethod, isGenerator, !0) : (this.isNonstaticConstructor(publicMethod) && this.raise(Errors.ConstructorIsAsync, publicMethod.key), this.pushClassMethod(classBody, publicMethod, isGenerator, !0, !1, !1));
    } else if ((maybeContextualKw === "get" || maybeContextualKw === "set") && !(this.match(51) && this.isLineTerminator())) {
      this.resetPreviousNodeTrailingComments(key2), method.kind = maybeContextualKw;
      let isPrivate2 = this.match(137);
      this.parseClassElementName(publicMethod), isPrivate2 ? this.pushClassPrivateMethod(classBody, privateMethod, !1, !1) : (this.isNonstaticConstructor(publicMethod) && this.raise(Errors.ConstructorIsAccessor, publicMethod.key), this.pushClassMethod(classBody, publicMethod, !1, !1, !1, !1)), this.checkGetterSetterParams(publicMethod);
    } else if (maybeContextualKw === "accessor" && !this.isLineTerminator()) {
      this.expectPlugin("decoratorAutoAccessors"), this.resetPreviousNodeTrailingComments(key2);
      let isPrivate2 = this.match(137);
      this.parseClassElementName(publicProp), this.pushClassAccessorProperty(classBody, accessorProp, isPrivate2);
    } else this.isLineTerminator() ? isPrivate ? this.pushClassPrivateProperty(classBody, privateProp) : this.pushClassProperty(classBody, publicProp) : this.unexpected();
  }
  parseClassElementName(member2) {
    let {
      type,
      value
    } = this.state;
    if ((type === 131 || type === 133) && member2.static && value === "prototype" && this.raise(Errors.StaticPrototype, this.state.startLoc), type === 137) {
      value === "constructor" && this.raise(Errors.ConstructorClassPrivateField, this.state.startLoc);
      let key2 = this.parsePrivateName();
      return member2.key = key2, key2;
    }
    return this.parsePropertyName(member2), member2.key;
  }
  parseClassStaticBlock(classBody, member2) {
    this.scope.enter(720);
    let oldLabels = this.state.labels;
    this.state.labels = [], this.prodParam.enter(0);
    let body = member2.body = [];
    this.parseBlockOrModuleBlockBody(body, void 0, !1, 4), this.next(), this.prodParam.exit(), this.scope.exit(), this.state.labels = oldLabels, classBody.body.push(this.finishNode(member2, "StaticBlock")), member2.decorators?.length && this.raise(Errors.DecoratorStaticBlock, member2);
  }
  pushClassProperty(classBody, prop) {
    !prop.computed && this.nameIsConstructor(prop.key) && this.raise(Errors.ConstructorClassField, prop.key), classBody.body.push(this.parseClassProperty(prop));
  }
  pushClassPrivateProperty(classBody, prop) {
    let node = this.parseClassPrivateProperty(prop);
    classBody.body.push(node), this.classScope.declarePrivateName(this.getPrivateNameSV(node.key), 0, node.key.start);
  }
  pushClassAccessorProperty(classBody, prop, isPrivate) {
    !isPrivate && !prop.computed && this.nameIsConstructor(prop.key) && this.raise(Errors.ConstructorClassField, prop.key);
    let node = this.parseClassAccessorProperty(prop);
    classBody.body.push(node), isPrivate && this.classScope.declarePrivateName(this.getPrivateNameSV(node.key), 0, node.key.start);
  }
  pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper) {
    classBody.body.push(this.parseMethod(method, isGenerator, isAsync, isConstructor, allowsDirectSuper, "ClassMethod", !0));
  }
  pushClassPrivateMethod(classBody, method, isGenerator, isAsync) {
    let node = this.parseMethod(method, isGenerator, isAsync, !1, !1, "ClassPrivateMethod", !0);
    classBody.body.push(node);
    let kind2 = node.kind === "get" ? node.static ? 6 : 2 : node.kind === "set" ? node.static ? 5 : 1 : 0;
    this.declareClassPrivateMethodInScope(node, kind2);
  }
  declareClassPrivateMethodInScope(node, kind2) {
    this.classScope.declarePrivateName(this.getPrivateNameSV(node.key), kind2, node.key.start);
  }
  parsePostMemberNameModifiers(methodOrProp) {
  }
  parseClassPrivateProperty(node) {
    return this.parseInitializer(node), this.semicolon(), this.finishNode(node, "ClassPrivateProperty");
  }
  parseClassProperty(node) {
    return this.parseInitializer(node), this.semicolon(), this.finishNode(node, "ClassProperty");
  }
  parseClassAccessorProperty(node) {
    return this.parseInitializer(node), this.semicolon(), this.finishNode(node, "ClassAccessorProperty");
  }
  parseInitializer(node) {
    this.scope.enter(592), this.expressionScope.enter(sharedExpressionScope), this.prodParam.enter(0), node.value = this.eat(25) ? this.parseMaybeAssignAllowIn() : null, this.expressionScope.exit(), this.prodParam.exit(), this.scope.exit();
  }
  parseClassId(node, isStatement, optionalId, bindingType = 8331) {
    if (tokenIsIdentifier(this.state.type))
      node.id = this.parseIdentifier(), this.checkStrictBindReservedWord(node.id, bindingType), isStatement && this.declareNameFromIdentifier(node.id, bindingType);
    else if (optionalId || !isStatement)
      node.id = null;
    else
      throw this.raise(Errors.MissingClassName, this.state.startLoc);
  }
  parseClassSuper(node) {
    this.eat(77) ? (this.state.canStartArrow = !1, this.classHeritageStart = this.state.start, node.superClass = this.parseExprSubscripts()) : node.superClass = null;
  }
  parseStructDeclaration(node, optionalId) {
    this.next();
    let oldStrict = this.state.strict;
    return this.state.strict = !0, this.parseClassId(node, !0, optionalId), this.parseClassSuper(node), node.body = this.parseStructBody(!!node.superClass, oldStrict), this.finishNode(node, "StructDeclaration");
  }
  parseStructBody(hadSuperClass, oldStrict) {
    this.classScope.enter();
    let state = {
      hadConstructor: !1,
      hadSuperClass
    }, structBody = this.startNode();
    for (structBody.body = [], this.expect(2); !this.match(4); ) {
      if (this.eat(9))
        continue;
      let member2 = this.startNode();
      this.parseClassMember(structBody, member2, state);
    }
    return this.state.strict = oldStrict, this.next(), this.classScope.exit(), this.finishNode(structBody, "StructBody");
  }
  parseExport(node, decorators) {
    let maybeDefaultIdentifier = this.parseMaybeImportPhase(node, !0), hasDefault = this.maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier), parseAfterDefault = !hasDefault || this.eat(8), hasStar = parseAfterDefault && this.eatExportStar(node), hasNamespace = hasStar && this.maybeParseExportNamespaceSpecifier(node), parseAfterNamespace = parseAfterDefault && !hasNamespace;
    if (hasStar && !hasNamespace) {
      if (hasDefault && this.unexpected(), decorators)
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      return node.phase === "defer" && this.raise(Errors.DeferExportInvalidAll, node), this.parseExportFrom(node, !0), this.sawUnambiguousESM = !0, this.finishNode(node, "ExportAllDeclaration");
    }
    let hasSpecifiers = parseAfterNamespace && this.maybeParseExportNamedSpecifiers(node), isFromRequired = hasDefault || hasStar || node.phase === "defer" || hasSpecifiers && node.specifiers[0]?.type === "ExportNamespaceSpecifier";
    hasDefault && parseAfterDefault && !hasStar && !hasSpecifiers && this.unexpected(null, 2);
    let hasDeclaration;
    if (isFromRequired || hasSpecifiers) {
      if (hasDeclaration = !1, decorators)
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      this.parseExportFrom(node, isFromRequired);
    } else
      hasDeclaration = this.maybeParseExportDeclaration(node);
    if (isFromRequired || hasSpecifiers || hasDeclaration) {
      let node2 = node;
      if (this.checkNamedExport(node2, !!node2.source), node2.declaration?.type === "ClassDeclaration")
        this.maybeTakeDecorators(decorators, node2.declaration, node2);
      else if (decorators)
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      return this.hasPlugin("deferredReexports") && (node2.phase ??= null), this.sawUnambiguousESM = !0, this.finishNode(node2, "ExportNamedDeclaration");
    }
    if (this.eat(61)) {
      let node2 = node, decl = this.parseExportDefaultExpression();
      if (node2.declaration = decl, decl.type === "ClassDeclaration")
        this.maybeTakeDecorators(decorators, decl, node2);
      else if (decorators)
        throw this.raise(Errors.UnsupportedDecoratorExport, node);
      return this.checkDuplicateExports(node, "default"), this.hasPlugin("exportDefaultFrom") && decl.type === "Identifier" && decl.name === "from" && decl.end - decl.start === 4 && !decl.extra?.parenthesized && this.raise(Errors.ExportDefaultFromAsIdentifier, decl), this.sawUnambiguousESM = !0, this.finishNode(node2, "ExportDefaultDeclaration");
    }
    throw this.unexpected(null, 2);
  }
  eatExportStar(_) {
    return this.eat(51);
  }
  maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier) {
    if (maybeDefaultIdentifier || this.isExportDefaultSpecifier()) {
      this.expectPlugin("exportDefaultFrom", maybeDefaultIdentifier?.start);
      let id = maybeDefaultIdentifier || this.parseIdentifier(!0), specifier = this.startNodeAtNode(id);
      return specifier.exported = id, node.specifiers = [this.finishNode(specifier, "ExportDefaultSpecifier")], !0;
    }
    return !1;
  }
  maybeParseExportNamespaceSpecifier(node) {
    if (this.isContextual(90)) {
      node.specifiers ??= [];
      let specifier = this.startNodeAt(this.state.lastTokStartLoc);
      return this.next(), specifier.exported = this.parseModuleExportName(), node.specifiers.push(this.finishNode(specifier, "ExportNamespaceSpecifier")), !0;
    }
    return !1;
  }
  maybeParseExportNamedSpecifiers(node) {
    if (this.match(2)) {
      let node2 = node;
      node2.specifiers || (node2.specifiers = []);
      let isTypeExport = node2.exportKind === "type", startLoc = this.state.startLoc;
      this.setLoc(startLoc);
      let specifiers = this.parseExportSpecifiers(isTypeExport);
      if (this.isContextual(90) && !this.hasPrecedingLineBreak()) {
        this.expectPlugin("namespaceImportFilter");
        let specifier = this.startNodeAt(startLoc);
        specifier.exportsFilter = this.toNamespaceExportsFilter(specifiers), this.next(), specifier.exported = this.parseModuleExportName(), node2.specifiers.push(this.finishNode(specifier, "ExportNamespaceSpecifier"));
      } else
        node2.specifiers.push(...specifiers);
      return node2.source = null, node2.attributes = [], node2.declaration = null, !0;
    }
    return !1;
  }
  maybeParseExportDeclaration(node) {
    return this.shouldParseExportDeclaration() ? (node.specifiers = [], node.source = null, node.attributes = [], node.declaration = this.parseExportDeclaration(node), !0) : !1;
  }
  isAsyncFunction() {
    if (!this.isContextual(92)) return !1;
    let next = this.nextTokenInLineStart();
    return this.isUnparsedContextual(next, "function");
  }
  parseExportDefaultExpression() {
    let expr = this.startNode();
    if (this.match(64))
      return this.next(), this.parseFunction(expr, 5);
    if (this.isAsyncFunction())
      return this.next(), this.next(), this.parseFunction(expr, 13);
    if (this.match(76))
      return this.parseClass(expr, !0, !0);
    if (this.isContextual(104)) {
      let next = this.nextTokenInLineStart(), nextCh = this.codePointAtPos(next);
      if (nextCh === 123 || this.chStartsBindingIdentifier(nextCh, next))
        return this.expectPlugin("structs"), this.parseStructDeclaration(expr, !0);
    }
    if (this.match(22))
      return this.parseClass(this.maybeTakeDecorators(this.parseDecorators(!1), this.startNode()), !0, !0);
    if (this.match(71) || this.match(70) || this.isLet() && !this.isReservedWordOnNewLineAfterLet(this.nextTokenStart()) || this.isUsing() || this.isAwaitUsing())
      throw this.raise(Errors.UnsupportedDefaultExport, this.state.startLoc);
    let res = this.parseMaybeAssignAllowIn();
    return this.semicolon(), res;
  }
  parseExportDeclaration(node) {
    return this.match(76) ? this.parseClass(this.startNode(), !0, !1) : this.isContextual(104) && this.nextTokenIsIdentifierOnSameLine() ? (this.expectPlugin("structs"), this.parseStructDeclaration(this.startNode(), !1)) : this.isContextual(97) ? this.parseVarStatement(this.startNode(), "let") : this.parseStatementListItem();
  }
  isExportDefaultSpecifier() {
    let {
      type
    } = this.state;
    if (tokenIsIdentifier(type)) {
      if (type === 92 && !this.state.containsEsc || type === 97)
        return !1;
      if ((type === 129 || type === 128 || type === 104) && !this.state.containsEsc) {
        let next2 = this.nextTokenStart(), nextChar = this.input.charCodeAt(next2);
        if (nextChar === 123 || this.chStartsBindingIdentifier(nextChar, next2) && !this.isUnparsedContextual(next2, "from"))
          return type !== 104 && this.expectOnePlugin(["flow", "typescript"]), !1;
      }
    } else if (!this.match(61))
      return !1;
    let next = this.nextTokenStart(), hasFrom = this.isUnparsedContextual(next, "from");
    if (this.input.charCodeAt(next) === 44 || tokenIsIdentifier(this.state.type) && hasFrom)
      return !0;
    if (this.match(61) && hasFrom) {
      let nextAfterFrom = this.input.charCodeAt(this.hasPlugin("exportDefaultFrom") ? this.nextTokenStartSince(next + 4) : this.nextTokenInLineStartSince(next + 4));
      return nextAfterFrom === 34 || nextAfterFrom === 39;
    }
    return !1;
  }
  parseExportFrom(node, expect) {
    this.eatContextual(95) ? (node.source = this.parseImportSource(), this.maybeParseImportAttributes(node)) : expect && this.unexpected(null, 95), this.semicolon();
  }
  shouldParseExportDeclaration() {
    let {
      type
    } = this.state;
    return type === 22 && (this.expectOnePlugin(["decorators", "decorators-legacy"]), this.hasPlugin("decorators")) ? !0 : this.isUsing() ? (this.raise(Errors.UsingDeclarationExport, this.state.startLoc), !0) : this.isAwaitUsing() ? (this.raise(Errors.UsingDeclarationExport, this.state.startLoc), !0) : type === 70 || type === 71 || type === 64 || type === 76 || this.isLet() || this.isAsyncFunction() || this.isContextual(104) && this.nextTokenIsIdentifierOnSameLine();
  }
  checkNamedExport(node, isFrom) {
    if (node.specifiers?.length)
      for (let specifier of node.specifiers) {
        let {
          exported
        } = specifier, exportName = exported.type === "Identifier" ? exported.name : exported.value;
        if (this.checkDuplicateExports(specifier, exportName), !isFrom && specifier.type === "ExportSpecifier") {
          let {
            local
          } = specifier;
          local.type !== "Identifier" ? this.raise(Errors.ExportBindingIsString, specifier, {
            localName: local.value,
            exportName,
            typeModifierIn: node.exportKind === "type" ? "declaration" : specifier.exportKind === "type" ? "specifier" : void 0
          }) : (this.checkReservedWord(local.name, local.start, !0, !1), this.scope.checkLocalExport(local));
        }
      }
    else if (node.declaration) {
      let decl = node.declaration;
      if (decl.type === "FunctionDeclaration" || decl.type === "ClassDeclaration" || decl.type === "StructDeclaration") {
        let {
          id
        } = decl;
        if (!id) throw new Error("Assertion failure");
        this.checkDuplicateExports(node, id.name);
      } else if (decl.type === "VariableDeclaration")
        for (let declaration of decl.declarations)
          this.checkDeclaration(declaration.id);
    }
  }
  checkDeclaration(node) {
    if (node.type === "Identifier")
      this.checkDuplicateExports(node, node.name);
    else if (node.type === "ObjectPattern")
      for (let prop of node.properties)
        this.checkDeclaration(prop);
    else if (node.type === "ArrayPattern")
      for (let elem of node.elements)
        elem && this.checkDeclaration(elem);
    else node.type === "ObjectProperty" ? this.checkDeclaration(node.value) : node.type === "RestElement" ? this.checkDeclaration(node.argument) : node.type === "AssignmentPattern" && this.checkDeclaration(node.left);
  }
  checkDuplicateExports(node, exportName) {
    this.exportedIdentifiers.has(exportName) && (exportName === "default" ? this.raise(Errors.DuplicateDefaultExport, node) : this.raise(Errors.DuplicateExport, node, {
      exportName
    })), this.exportedIdentifiers.add(exportName);
  }
  parseExportSpecifiers(isInTypeExport) {
    let nodes = [], first = !0;
    for (this.expect(2); !this.eat(4); ) {
      if (first)
        first = !1;
      else if (this.expect(8), this.eat(4)) break;
      let isMaybeTypeOnly = this.isContextual(129), isString = this.match(133), node = this.startNode();
      node.local = this.parseModuleExportName(), nodes.push(this.parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly));
    }
    return nodes;
  }
  parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly) {
    return this.eatContextual(90) ? node.exported = this.parseModuleExportName() : isString ? node.exported = this.cloneStringLiteral(node.local) : node.exported || (node.exported = this.cloneIdentifier(node.local)), this.finishNode(node, "ExportSpecifier");
  }
  parseModuleExportName() {
    if (this.match(133)) {
      let result = this.parseStringLiteral(this.state.value), surrogate = loneSurrogate.exec(result.value);
      return surrogate && this.raise(Errors.ModuleExportNameHasLoneSurrogate, result, {
        surrogateCharCode: surrogate[0].charCodeAt(0)
      }), result;
    }
    return this.parseIdentifier(!0);
  }
  toNamespaceExportsFilter(specifiers) {
    let seen = /* @__PURE__ */ new Set();
    return specifiers.map((specifier) => {
      let name2, alias, kind2;
      specifier.type === "ImportSpecifier" ? {
        imported: name2,
        local: alias,
        importKind: kind2
      } = specifier : {
        local: name2,
        exported: alias,
        exportKind: kind2
      } = specifier;
      let nameString = name2.type === "Identifier" ? name2.name : this.isStringModuleExportName(name2) ? name2.value : null;
      nameString !== null && (seen.has(nameString) && this.raise(Errors.FilteredNamespaceDuplicateName, name2, {
        name: nameString
      }), seen.add(nameString));
      let invalid = !1;
      return alias.start !== name2.start && (this.raise(Errors.FilteredNamespaceRename, alias), invalid = !0), (kind2 === "type" || kind2 === "typeof") && (this.raise(Errors.FilteredNamespaceTypeModifier, specifier), invalid = !0), invalid ? specifier : (this.replaceNodeInPendingComments(specifier, name2), name2);
    });
  }
  checkImportPhase(node) {
    if (node.phase == null)
      return;
    let {
      specifiers
    } = node, singleBindingType = specifiers.length === 1 ? specifiers[0].type : null;
    node.phase === "source" ? singleBindingType !== "ImportDefaultSpecifier" && this.raise(Errors.SourcePhaseImportRequiresDefault, node) : node.phase === "defer" && singleBindingType !== "ImportNamespaceSpecifier" && this.raise(Errors.DeferImportRequiresNamespace, node);
  }
  isPotentialImportPhase(isExport) {
    if (isExport) {
      if (!this.isContextual(94)) return !1;
      let ch = this.lookaheadCharCode();
      return ch === 123 || ch === 42;
    }
    return this.isContextual(102) || this.isContextual(94);
  }
  applyImportPhase(node, isExport, phase, loc) {
    if (isExport) {
      phase === "defer" && (this.expectPlugin("deferredReexports", loc), node.phase = "defer");
      return;
    }
    phase === "source" ? (this.expectPlugin("sourcePhaseImports", loc), node.phase = "source") : phase === "defer" ? (this.expectPlugin("deferredImportEvaluation", loc), node.phase = "defer") : (this.hasPlugin("sourcePhaseImports") || this.hasPlugin("deferredImportEvaluation")) && (node.phase = null);
  }
  parseMaybeImportPhase(node, isExport) {
    if (!this.isPotentialImportPhase(isExport))
      return this.applyImportPhase(node, isExport, null), null;
    let phaseIdentifier = this.startNode(), phaseIdentifierName = this.parseIdentifierName(!0), {
      type
    } = this.state;
    return (tokenIsKeywordOrIdentifier(type) ? type !== 95 || this.lookaheadCharCode() === 102 : type !== 8) ? (this.applyImportPhase(node, isExport, phaseIdentifierName, phaseIdentifier.start), null) : (this.applyImportPhase(node, isExport, null), this.createIdentifier(phaseIdentifier, phaseIdentifierName));
  }
  isPrecedingIdImportPhase(phase) {
    let {
      type
    } = this.state;
    return tokenIsIdentifier(type) ? type !== 95 || this.lookaheadCharCode() === 102 : type !== 8;
  }
  parseImport(node) {
    return this.match(133) ? this.parseImportSourceAndAttributes(node) : this.parseImportSpecifiersAndAfter(node, this.parseMaybeImportPhase(node, !1));
  }
  parseImportSpecifiersAndAfter(node, maybeDefaultIdentifier) {
    node.specifiers = [];
    let parseNext = !this.maybeParseDefaultImportSpecifier(node, maybeDefaultIdentifier) || this.eat(8), hasStar = parseNext && this.maybeParseStarImportSpecifier(node);
    return parseNext && !hasStar && this.parseNamedOrFilteredImportSpecifiers(node), this.expectContextual(95), this.parseImportSourceAndAttributes(node);
  }
  parseImportSourceAndAttributes(node) {
    return node.specifiers ??= [], node.source = this.parseImportSource(), this.maybeParseImportAttributes(node), this.checkImportPhase(node), this.semicolon(), this.sawUnambiguousESM = !0, this.finishNode(node, "ImportDeclaration");
  }
  parseImportSource() {
    return this.match(133) || this.unexpected(), this.parseExprAtom();
  }
  parseImportSpecifierLocal(node, specifier, type) {
    specifier.local = this.parseIdentifier(), node.specifiers.push(this.finishImportSpecifier(specifier, type));
  }
  finishImportSpecifier(specifier, type) {
    return this.checkLVal(specifier.local, {
      type
    }, 8201), this.finishNode(specifier, type);
  }
  parseImportAttributes() {
    this.expect(2);
    let attrs = [], attrNames = /* @__PURE__ */ new Set();
    do {
      if (this.match(4))
        break;
      let node = this.startNode(), keyName = this.state.value;
      if (attrNames.has(keyName) && this.raise(Errors.ModuleAttributesWithDuplicateKeys, this.state.startLoc, {
        key: keyName
      }), attrNames.add(keyName), this.match(133) ? node.key = this.parseStringLiteral(keyName) : node.key = this.parseIdentifier(!0), this.expect(10), !this.match(133))
        throw this.raise(Errors.ModuleAttributeInvalidValue, this.state.startLoc);
      node.value = this.parseStringLiteral(this.state.value), attrs.push(this.finishNode(node, "ImportAttribute"));
    } while (this.eat(8));
    return this.expect(4), attrs;
  }
  maybeParseImportAttributes(node) {
    let attributes;
    if (this.match(72)) {
      if (this.hasPrecedingLineBreak() && this.lookaheadCharCode() === 40)
        return;
      this.next(), attributes = this.parseImportAttributes();
    } else
      attributes = [];
    node.attributes = attributes;
  }
  maybeParseDefaultImportSpecifier(node, maybeDefaultIdentifier) {
    if (maybeDefaultIdentifier) {
      let specifier = this.startNodeAtNode(maybeDefaultIdentifier);
      return specifier.local = maybeDefaultIdentifier, node.specifiers.push(this.finishImportSpecifier(specifier, "ImportDefaultSpecifier")), !0;
    } else if (tokenIsKeywordOrIdentifier(this.state.type))
      return this.parseImportSpecifierLocal(node, this.startNode(), "ImportDefaultSpecifier"), !0;
    return !1;
  }
  maybeParseStarImportSpecifier(node) {
    if (this.match(51)) {
      let specifier = this.startNode();
      return this.next(), this.expectContextual(90), this.parseImportSpecifierLocal(node, specifier, "ImportNamespaceSpecifier"), !0;
    }
    return !1;
  }
  parseNamedOrFilteredImportSpecifiers(node) {
    let startLoc = this.state.startLoc;
    this.setLoc(startLoc);
    let specifiersStart = node.specifiers.length;
    if (this.parseNamedImportSpecifiers(node), this.isContextual(90)) {
      this.expectPlugin("namespaceImportFilter");
      let specifier = this.startNodeAt(startLoc);
      specifier.exportsFilter = this.toNamespaceExportsFilter(node.specifiers.splice(specifiersStart)), this.next(), this.parseImportSpecifierLocal(node, specifier, "ImportNamespaceSpecifier");
      return;
    }
    let isInTypeOnlyImport = node.importKind === "type" || node.importKind === "typeof";
    for (let i = specifiersStart; i < node.specifiers.length; i++)
      this.checkImportSpecifier(node.specifiers[i], isInTypeOnlyImport);
  }
  parseNamedImportSpecifiers(node) {
    let first = !0;
    for (this.expect(2); !this.eat(4); ) {
      if (first)
        first = !1;
      else {
        if (this.eat(10))
          throw this.raise(Errors.DestructureNamedImport, this.state.startLoc);
        if (this.expect(8), this.eat(4)) break;
      }
      let specifier = this.startNode(), importedIsString = this.match(133), isMaybeTypeOnly = this.isContextual(129);
      specifier.imported = this.parseModuleExportName();
      let importSpecifier = this.parseImportSpecifier(specifier, importedIsString, node.importKind === "type" || node.importKind === "typeof", isMaybeTypeOnly);
      node.specifiers.push(importSpecifier);
    }
  }
  parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly) {
    return this.eatContextual(90) ? specifier.local = this.parseIdentifier() : specifier.local ??= this.cloneIdentifier(specifier.imported), this.finishNode(specifier, "ImportSpecifier");
  }
  checkImportSpecifier(specifier, isInTypeOnlyImport, bindingType = 8201, checkReservedWord = !0) {
    let {
      imported,
      local
    } = specifier;
    if (this.isStringModuleExportName(local))
      throw this.raise(Errors.ImportBindingIsString, specifier, {
        importName: imported.value
      });
    checkReservedWord && local.start === imported.start && this.checkReservedWord(local.name, local.start, !0, !0), this.checkLVal(local, {
      type: "ImportSpecifier"
    }, bindingType);
  }
  isStringModuleExportName(node) {
    return node.type === "StringLiteral" || node.type === "Literal";
  }
  isThisParam(param) {
    return param.type === "Identifier" && param.name === "this";
  }
}, keywordAndTSRelationalOperator = /in(?:stanceof)?|as|satisfies/y;
function nonNull(x) {
  if (x == null)
    throw new Error(`Unexpected ${x} value.`);
  return x;
}
function assert(x) {
  if (!x)
    throw new Error("Assert fail");
}
var TSErrorTemplates = {
  AbstractMethodHasImplementation: ({
    methodName
  }) => `Method '${methodName}' cannot have an implementation because it is marked abstract.`,
  AbstractPropertyHasInitializer: ({
    propertyName
  }) => `Property '${propertyName}' cannot have an initializer because it is marked abstract.`,
  AccessorCannotBeOptional: "An 'accessor' property cannot be declared optional.",
  AccessorCannotDeclareThisParameter: "'get' and 'set' accessors cannot declare 'this' parameters.",
  AccessorCannotHaveTypeParameters: "An accessor cannot have type parameters.",
  ClassMethodHasDeclare: "Class methods cannot have the 'declare' modifier.",
  ClassMethodHasReadonly: "Class methods cannot have the 'readonly' modifier.",
  ConstInitializerMustBeStringOrNumericLiteralOrLiteralEnumReference: "A 'const' initializer in an ambient context must be a string or numeric literal or literal enum reference.",
  ConstructorHasTypeParameters: "Type parameters cannot appear on a constructor declaration.",
  DeclaratorDefiniteAssertionRequiresTypeAnnotation: "Declarations with definite assignment assertions must also have type annotations.",
  DeclaratorDefiniteAssertionWithInitializer: "Declarations with initializers cannot also have definite assignment assertions.",
  DeclareAccessor: ({
    kind: kind2
  }) => `'declare' is not allowed in ${kind2}ters.`,
  DeclareClassFieldHasInitializer: "Initializers are not allowed in ambient contexts.",
  DeclareFunctionHasImplementation: "An implementation cannot be declared in ambient contexts.",
  DecoratorAbstractMethod: ({
    kind: kind2
  }) => `Decorators can't be used with ${kind2.startsWith("a") ? "an" : "a"} ${kind2}.`,
  DuplicateAccessibilityModifier: ({
    modifier
  }) => `Accessibility modifier already seen: '${modifier}'.`,
  DuplicateModifier: ({
    modifier
  }) => `Duplicate modifier: '${modifier}'.`,
  EmptyHeritageClauseType: ({
    token
  }) => `'${token}' list cannot be empty.`,
  EmptyNamespaceName: "Namespace must be given a name.",
  EmptyTypeArguments: "Type argument list cannot be empty.",
  EmptyTypeParameters: "Type parameter list cannot be empty.",
  ExpectedAmbientAfterExportDeclare: "'export declare' must be followed by an ambient declaration.",
  ExportAssignmentInTSNamespace: "An export assignment cannot be used in a namespace.",
  ExportInTSNamespace: "Export declarations are not permitted in a namespace.",
  ImportAliasHasImportType: "An import alias can not use 'import type'.",
  ImportInTSNamespace: "Import declarations in a namespace cannot reference a module.",
  IncompatibleModifiers: ({
    modifiers
  }) => `'${modifiers[0]}' modifier cannot be used with '${modifiers[1]}' modifier.`,
  IndexSignatureHasAbstract: "Index signatures cannot have the 'abstract' modifier.",
  IndexSignatureHasAccessibility: ({
    modifier
  }) => `Index signatures cannot have an accessibility modifier ('${modifier}').`,
  IndexSignatureHasDeclare: "Index signatures cannot have the 'declare' modifier.",
  IndexSignatureHasOverride: "'override' modifier cannot appear on an index signature.",
  IndexSignatureHasStatic: "Index signatures cannot have the 'static' modifier.",
  InitializerNotAllowedInAmbientContext: "Initializers are not allowed in ambient contexts.",
  InlineModuleDeclarationMustUseString: "`module ... {}` declarations must have a string name. Use `namespace ... {}` instead.",
  InvalidHeritageClauseType: ({
    token
  }) => `'${token}' list can only include identifiers or qualified-names with optional type arguments.`,
  InvalidModifierOnAwaitUsingDeclaration: (modifier) => `'${modifier}' modifier cannot appear on an await using declaration.`,
  InvalidModifierOnTypeMember: ({
    modifier
  }) => `'${modifier}' modifier cannot appear on a type member.`,
  InvalidModifierOnTypeParameter: ({
    modifier
  }) => `'${modifier}' modifier cannot appear on a type parameter.`,
  InvalidModifierOnTypeParameterPositions: ({
    modifier
  }) => `'${modifier}' modifier can only appear on a type parameter of a class, interface or type alias.`,
  InvalidModifierOnUsingDeclaration: (modifier) => `'${modifier}' modifier cannot appear on a using declaration.`,
  InvalidModifiersOrder: ({
    orderedModifiers
  }) => `'${orderedModifiers[0]}' modifier must precede '${orderedModifiers[1]}' modifier.`,
  InvalidNamespaceName: (value) => `Namespace name cannot be '${value}'.`,
  InvalidPropertyAccessAfterInstantiationExpression: "Invalid property access after an instantiation expression. You can either wrap the instantiation expression in parentheses, or delete the type arguments.",
  InvalidTupleMemberLabel: "Tuple members must be labeled with a simple identifier.",
  MissingInterfaceName: "'interface' declarations must be followed by an identifier.",
  NamespaceExportInTSNamespace: "Global module exports may only appear at top level.",
  NonAbstractClassHasAbstractMethod: "Abstract methods can only appear within an abstract class.",
  NonClassMethodPropertyHasAbstractModifier: "'abstract' modifier can only appear on a class, method, or property declaration.",
  OptionalTypeBeforeRequired: "A required element cannot follow an optional element.",
  OverrideNotInSubClass: "This member cannot have an 'override' modifier because its containing class does not extend another class.",
  PatternIsOptional: "A binding pattern parameter cannot be optional in an implementation signature.",
  PrivateElementHasAbstract: "Private elements cannot have the 'abstract' modifier.",
  PrivateElementHasAccessibility: ({
    modifier
  }) => `Private elements cannot have an accessibility modifier ('${modifier}').`,
  ReadonlyForMethodSignature: "'readonly' modifier can only appear on a property declaration or index signature.",
  ReservedArrowTypeParam: "This syntax is reserved in files with the .mts or .cts extension. Add a trailing comma, as in `<T,>() => ...`.",
  ReservedTypeAssertion: "This syntax is reserved in files with the .mts or .cts extension. Use an `as` expression instead.",
  SetAccessorCannotHaveOptionalParameter: "A 'set' accessor cannot have an optional parameter.",
  SetAccessorCannotHaveRestParameter: "A 'set' accessor cannot have rest parameter.",
  SetAccessorCannotHaveReturnType: "A 'set' accessor cannot have a return type annotation.",
  SingleTypeParameterWithoutTrailingComma: ({
    typeParameterName
  }) => `Single type parameter ${typeParameterName} should have a trailing comma. Example usage: <${typeParameterName},>.`,
  StaticBlockCannotHaveModifier: "Static class blocks cannot have any modifier.",
  TupleOptionalAfterType: "A labeled tuple optional element must be declared using a question mark after the name and before the colon (`name?: type`), rather than after the type (`name: type?`).",
  TypeAnnotationAfterAssign: "Type annotations must come before default assignments, e.g. instead of `age = 25: number` use `age: number = 25`.",
  TypeImportCannotSpecifyDefaultAndNamed: "A type-only import can specify a default import or named bindings, but not both.",
  TypeModifierIsUsedInTypeExports: "The 'type' modifier cannot be used on a named export when 'export type' is used on its export statement.",
  TypeModifierIsUsedInTypeImports: "The 'type' modifier cannot be used on a named import when 'import type' is used on its import statement.",
  UnexpectedParameterInitializer: "A parameter initializer is only allowed in a function or constructor implementation.",
  UnexpectedParameterModifier: "A parameter property is only allowed in a constructor implementation.",
  UnexpectedReadonly: "'readonly' type modifier is only permitted on array and tuple literal types.",
  UnexpectedTypeAnnotation: "Did not expect a type annotation here.",
  UnexpectedTypeCastInParameter: "Unexpected type cast in parameter position.",
  UnexpectedTypeDeclaration: (type) => `'${type}' declarations can only be declared inside a block.`,
  UnsupportedImportTypeArgument: "Argument in a type import must be a string literal.",
  UnsupportedParameterPropertyKind: "A parameter property may not be declared using a binding pattern.",
  UnsupportedSignatureParameterKind: ({
    type
  }) => `Name in a signature must be an Identifier, ObjectPattern or ArrayPattern, instead got ${type}.`,
  UsingDeclarationInAmbientContext: (kind2) => `'${kind2}' declarations are not allowed in ambient contexts.`
}, TSErrors = ParseErrorEnum`typescript`(TSErrorTemplates);
function keywordTypeFromName(value) {
  switch (value) {
    case "any":
      return "TSAnyKeyword";
    case "boolean":
      return "TSBooleanKeyword";
    case "bigint":
      return "TSBigIntKeyword";
    case "never":
      return "TSNeverKeyword";
    case "number":
      return "TSNumberKeyword";
    case "object":
      return "TSObjectKeyword";
    case "string":
      return "TSStringKeyword";
    case "symbol":
      return "TSSymbolKeyword";
    case "undefined":
      return "TSUndefinedKeyword";
    case "unknown":
      return "TSUnknownKeyword";
    default:
      return;
  }
}
function tsIsAccessModifier(modifier) {
  return modifier === "private" || modifier === "public" || modifier === "protected";
}
function tsIsVarianceAnnotations(modifier) {
  return modifier === "in" || modifier === "out";
}
function tsTokenCanFollowModifier(type) {
  return type === 0 || type === 2 || type === 51 || type === 17 || type === 137 || tokenIsLiteralPropertyName(type);
}
function tsIsEntityName(node) {
  if (node.extra?.parenthesized)
    return !1;
  switch (node.type) {
    case "Identifier":
      return !0;
    case "MemberExpression":
      return !node.computed && tsIsEntityName(node.object);
    case "TSInstantiationExpression":
      return tsIsEntityName(node.expression);
    default:
      return !1;
  }
}
function tsIsTypeCast(node) {
  switch (node.type) {
    case "TSAsExpression":
    case "TSSatisfiesExpression":
    case "TSNonNullExpression":
    case "TSTypeAssertion":
      return !0;
    default:
      return !1;
  }
}
function tsIsInvalidArrowParamsError(error, returnTypeStart) {
  if (error.pos >= returnTypeStart) return !1;
  switch (error.reasonCode) {
    case "AwaitBindingIdentifier":
    case "AwaitExpressionFormalParameter":
    case "IllegalLanguageModeDirective":
    case "ParamDupe":
    case "StrictEvalArgumentsBinding":
    case "VarRedeclaration":
    case "YieldInParameter":
      return !1;
    default:
      return !0;
  }
}
function tsHasUnambiguousArrowParams(params) {
  if (!params?.length) return !0;
  let first = params[0];
  switch ((first?.type === "AssignmentPattern" || first?.type === "AssignmentExpression") && (first = first.left), first?.type) {
    case "RestElement":
    case "SpreadElement":
      return !0;
    case "TSTypeCastExpression":
      return first.expression.type === "Identifier" || first.expression.type === "ThisExpression";
    case "Identifier":
      return !!first.typeAnnotation || !!first.optional;
    default:
      return !1;
  }
}
var ClassMemberModifiers = buildModifiersMap(["declare", "private", "public", "protected", "override", "abstract", "readonly", "static"], ["in", "out"]), IndexSignatureModifiers = buildModifiersMap(["readonly"], ["declare", "abstract", "private", "protected", "public", "static", "override"]), BindingElementModifiers = buildModifiersMap(["public", "private", "protected", "override", "readonly"]), AccessModifiers = buildModifiersMap(["private", "public", "protected"]);
function createTypeParameterParser(allowed, disallowed, errorTemplate = TSErrors.InvalidModifierOnTypeParameter) {
  let modifiers = buildModifiersMap(allowed, disallowed);
  return function() {
    let node = this.startNode();
    return this.tsParseModifiers(modifiers, errorTemplate, node), node.name = this.tsParseTypeParameterName(), node.constraint = this.tsEatThenParseType(77), node.default = this.tsEatThenParseType(25), this.finishNode(node, "TSTypeParameter");
  };
}
var disallowedTypeParameterModifiers = ["public", "private", "protected", "readonly", "declare", "abstract", "override"], parseInOutTypeParameter = createTypeParameterParser(["in", "out"], ["const", ...disallowedTypeParameterModifiers]), parseConstTypeParameter = createTypeParameterParser(["const"], ["in", "out"], TSErrors.InvalidModifierOnTypeParameterPositions), parseInOutConstTypeParameter = createTypeParameterParser(["in", "out", "const"], disallowedTypeParameterModifiers);
function typescript(superClass) {
  return class extends superClass {
    getScopeHandler() {
      return TypeScriptScopeHandler;
    }
    tsIsIdentifier() {
      return tokenIsIdentifier(this.state.type);
    }
    tsParseModifier(modifiers, stopOnStartOfClassStaticBlock, hasSeenStaticModifier) {
      if (!tokenIsIdentifier(this.state.type) && this.state.type !== 54 && this.state.type !== 71)
        return;
      let modifier = this.state.value;
      if (modifiers.has(modifier)) {
        if (hasSeenStaticModifier && this.match(103) || stopOnStartOfClassStaticBlock && this.tsIsStartOfStaticBlocks())
          return;
        let next = this.lookahead();
        if (!tsTokenCanFollowModifier(next.type) || !this.match(103) && hasNewLine(this.input, this.state.end, next.start))
          return;
        let escapedKeywordLoc = this.state.containsEsc && !tokenIsIdentifier(this.state.type) ? this.state.startLoc : null;
        return escapedKeywordLoc && (this.state.containsEsc = !1), this.next(), escapedKeywordLoc && this.raise(Errors.InvalidEscapedReservedWord, escapedKeywordLoc, {
          reservedWord: modifier
        }), modifier;
      }
    }
    tsParseModifiers(modifiers, errorTemplate = TSErrors.InvalidModifierOnTypeMember, modified, stopOnStartOfClassStaticBlock = !1) {
      let enforceOrder = (loc, modifier, before, after) => {
        modifier === before && modified[after] && this.raise(TSErrors.InvalidModifiersOrder, loc, {
          orderedModifiers: [before, after]
        });
      }, incompatible = (loc, modifier, mod1, mod2) => {
        (modified[mod1] && modifier === mod2 || modified[mod2] && modifier === mod1) && this.raise(TSErrors.IncompatibleModifiers, loc, {
          modifiers: [mod1, mod2]
        });
      };
      for (; ; ) {
        let {
          startLoc
        } = this.state, modifier = this.tsParseModifier(modifiers, stopOnStartOfClassStaticBlock, modified.static);
        if (!modifier) break;
        tsIsAccessModifier(modifier) ? modified.accessibility ? this.raise(TSErrors.DuplicateAccessibilityModifier, startLoc, {
          modifier
        }) : (enforceOrder(startLoc, modifier, modifier, "override"), enforceOrder(startLoc, modifier, modifier, "static"), enforceOrder(startLoc, modifier, modifier, "readonly"), modified.accessibility = modifier) : tsIsVarianceAnnotations(modifier) ? (modified[modifier] && this.raise(TSErrors.DuplicateModifier, startLoc, {
          modifier
        }), modified[modifier] = !0, enforceOrder(startLoc, modifier, "in", "out")) : (Object.hasOwn(modified, modifier) ? this.raise(TSErrors.DuplicateModifier, startLoc, {
          modifier
        }) : (enforceOrder(startLoc, modifier, "static", "readonly"), enforceOrder(startLoc, modifier, "static", "override"), enforceOrder(startLoc, modifier, "override", "readonly"), enforceOrder(startLoc, modifier, "abstract", "override"), incompatible(startLoc, modifier, "declare", "override"), incompatible(startLoc, modifier, "static", "abstract")), modified[modifier] = !0), modifiers.get(modifier) || this.raise(errorTemplate, startLoc, {
          modifier
        });
      }
    }
    tsIsListTerminator(kind2) {
      switch (kind2) {
        case "EnumMembers":
        case "TypeMembers":
          return this.match(4);
        case "HeritageClauseElement":
          return this.match(2);
        case "TupleElementTypes":
          return this.match(1);
        case "TypeParametersOrArguments":
          return this.match(44);
      }
    }
    tsParseList(kind2, parseElement) {
      let result = [];
      for (; !this.tsIsListTerminator(kind2); )
        result.push(parseElement.call(this));
      return result;
    }
    tsParseDelimitedList(kind2, parseElement, refTrailingCommaPos) {
      return nonNull(this.tsParseDelimitedListWorker(kind2, parseElement, !0, refTrailingCommaPos));
    }
    tsParseDelimitedListWorker(kind2, parseElement, expectSuccess, refTrailingCommaPos) {
      let result = [], trailingCommaPos = -1;
      for (; !this.tsIsListTerminator(kind2); ) {
        trailingCommaPos = -1;
        let element = parseElement.call(this);
        if (element == null)
          return;
        if (result.push(element), this.eat(8)) {
          trailingCommaPos = this.state.lastTokStartLoc.index;
          continue;
        }
        if (this.tsIsListTerminator(kind2))
          break;
        expectSuccess && this.expect(8);
        return;
      }
      return refTrailingCommaPos && (refTrailingCommaPos.value = trailingCommaPos), result;
    }
    tsParseBracketedList(kind2, parseElement, bracket, skipFirstToken, refTrailingCommaPos) {
      skipFirstToken || (bracket ? this.expect(0) : this.expect(43));
      let result = this.tsParseDelimitedList(kind2, parseElement, refTrailingCommaPos);
      return bracket ? this.expect(1) : this.expect(44), result;
    }
    tsParseImportType() {
      let node = this.startNode();
      return this.expect(79), this.expect(6), this.match(133) ? node.source = this.parseStringLiteral(this.state.value) : (this.raise(TSErrors.UnsupportedImportTypeArgument, this.state.startLoc), node.source = this.tsParseNonConditionalType()), this.eat(8) ? node.options = this.tsParseImportTypeOptions() : node.options = null, this.expect(7), this.eat(12) && (node.qualifier = this.tsParseEntityName(3)), this.match(43) && (node.typeArguments = this.tsParseTypeArguments()), this.finishNode(node, "TSImportType");
    }
    tsParseImportTypeOptions() {
      let node = this.startNode();
      this.expect(2);
      let withProperty = this.startNode();
      return this.isContextual(72) ? (withProperty.method = !1, withProperty.key = this.parseIdentifier(!0), withProperty.computed = !1, withProperty.shorthand = !1) : this.unexpected(null, 72), this.expect(10), withProperty.value = this.tsParseImportTypeWithPropertyValue(), node.properties = [this.finishObjectProperty(withProperty)], this.eat(8), this.expect(4), this.finishNode(node, "ObjectExpression");
    }
    tsParseImportTypeWithPropertyValue() {
      let node = this.startNode(), properties = [];
      for (this.expect(2); !this.match(4); ) {
        let type = this.state.type;
        tokenIsIdentifier(type) || type === 133 ? properties.push(super.parsePropertyDefinition(null)) : this.unexpected(), this.eat(8);
      }
      return node.properties = properties, this.next(), this.finishNode(node, "ObjectExpression");
    }
    tsParseEntityName(flags) {
      let entity;
      if (flags & 1 && this.match(74))
        if (flags & 2)
          entity = this.parseIdentifier(!0);
        else {
          let node = this.startNode();
          this.next(), entity = this.finishNode(node, "ThisExpression");
        }
      else
        entity = this.parseIdentifier(!!(flags & 1));
      for (; this.eat(12); ) {
        let node = this.startNodeAtNode(entity);
        node.left = entity, node.right = this.parseIdentifier(!!(flags & 1)), entity = this.finishNode(node, "TSQualifiedName");
      }
      return entity;
    }
    tsParseTypeReference() {
      let node = this.startNode();
      return node.typeName = this.tsParseEntityName(1), !this.hasPrecedingLineBreak() && this.match(43) && (node.typeArguments = this.tsParseTypeArguments()), this.finishNode(node, "TSTypeReference");
    }
    tsParseThisTypePredicate(lhs) {
      this.next();
      let node = this.startNodeAtNode(lhs);
      return node.parameterName = lhs, node.typeAnnotation = this.tsParseTypeAnnotation(!1), node.asserts = !1, this.finishNode(node, "TSTypePredicate");
    }
    tsParseThisTypeNode() {
      let node = this.startNode();
      return this.next(), this.finishNode(node, "TSThisType");
    }
    tsParseTypeQuery() {
      let node = this.startNode();
      return this.expect(83), this.match(79) ? node.exprName = this.tsParseImportType() : node.exprName = this.tsParseEntityName(1), !this.hasPrecedingLineBreak() && this.match(43) && (node.typeArguments = this.tsParseTypeArguments()), this.finishNode(node, "TSTypeQuery");
    }
    tsTryParseTypeParameters(parseTypeParameter) {
      if (this.match(43))
        return this.tsParseTypeParameters(parseTypeParameter);
    }
    tsParseTypeParameters(parseTypeParameter) {
      let node = this.startNode();
      this.match(43) || this.match(141) ? this.next() : this.unexpected();
      let refTrailingCommaPos = {
        value: -1
      };
      return node.params = this.tsParseBracketedList("TypeParametersOrArguments", parseTypeParameter, !1, !0, refTrailingCommaPos), node.params.length === 0 && this.raise(TSErrors.EmptyTypeParameters, node), refTrailingCommaPos.value !== -1 && this.addExtra(node, "trailingComma", refTrailingCommaPos.value), this.finishNode(node, "TSTypeParameterDeclaration");
    }
    tsFillSignature(returnToken, signature) {
      let returnTokenRequired = returnToken === 15, paramsKey = "params", returnTypeKey = "returnType";
      signature.typeParameters = this.tsTryParseTypeParameters(parseConstTypeParameter), this.expect(6), signature[paramsKey] = this.tsParseBindingListForSignature(), returnTokenRequired ? signature[returnTypeKey] = this.tsParseTypeOrTypePredicateAnnotation(returnToken) : this.match(returnToken) && (signature[returnTypeKey] = this.tsParseTypeOrTypePredicateAnnotation(returnToken));
    }
    tsParseBindingListForSignature() {
      let list = super.parseBindingList(7, 41, 2);
      for (let pattern of list) {
        let {
          type
        } = pattern;
        (type === "AssignmentPattern" || type === "TSParameterProperty") && this.raise(TSErrors.UnsupportedSignatureParameterKind, pattern, {
          type
        });
      }
      return list;
    }
    tsParseTypeMemberSemicolon() {
      !this.eat(8) && !this.isLineTerminator() && this.expect(9);
    }
    tsParseSignatureMember(kind2, node) {
      return this.tsFillSignature(10, node), this.tsParseTypeMemberSemicolon(), this.finishNode(node, kind2);
    }
    tsIsUnambiguouslyIndexSignature() {
      return this.nextToken(), tokenIsIdentifier(this.state.type) ? (this.nextToken(), this.match(10)) : !1;
    }
    tsTryParseIndexSignature(node) {
      if (!(this.match(0) && this.tsTokenLookAhead(this.tsIsUnambiguouslyIndexSignature)))
        return;
      this.expect(0);
      let id = this.parseIdentifier();
      id.typeAnnotation = this.tsParseTypeAnnotation(), this.resetEndLocation(id), this.expect(1), node.parameters = [id];
      let type = this.tsTryParseTypeAnnotation();
      return type && (node.typeAnnotation = type), this.tsParseTypeMemberSemicolon(), this.finishNode(node, "TSIndexSignature");
    }
    tsParsePropertyOrMethodSignature(node, readonly) {
      if (this.eat(13) && (node.optional = !0), this.match(6) || this.match(43)) {
        readonly && this.raise(TSErrors.ReadonlyForMethodSignature, node);
        let method = node;
        if (method.kind && this.match(43) && this.raise(TSErrors.AccessorCannotHaveTypeParameters, this.state.curPosition()), this.tsFillSignature(10, method), this.tsParseTypeMemberSemicolon(), method.kind === "get")
          method.params.length > 0 && (this.raise(Errors.BadGetterArity, this.state.curPosition()), this.isThisParam(method.params[0]) && this.raise(TSErrors.AccessorCannotDeclareThisParameter, this.state.curPosition()));
        else if (method.kind === "set") {
          if (method.params.length !== 1)
            this.raise(Errors.BadSetterArity, this.state.curPosition());
          else {
            let firstParameter = method.params[0];
            this.isThisParam(firstParameter) && this.raise(TSErrors.AccessorCannotDeclareThisParameter, this.state.curPosition()), firstParameter.type === "Identifier" && firstParameter.optional && this.raise(TSErrors.SetAccessorCannotHaveOptionalParameter, this.state.curPosition()), firstParameter.type === "RestElement" && this.raise(TSErrors.SetAccessorCannotHaveRestParameter, this.state.curPosition());
          }
          method.returnType && this.raise(TSErrors.SetAccessorCannotHaveReturnType, method.returnType);
        } else
          method.kind = "method";
        return this.finishNode(method, "TSMethodSignature");
      } else {
        let property = node;
        readonly && (property.readonly = !0);
        let type = this.tsTryParseTypeAnnotation();
        return type && (property.typeAnnotation = type), this.tsParseTypeMemberSemicolon(), this.finishNode(property, "TSPropertySignature");
      }
    }
    tsParseTypeMember() {
      let node = this.startNode();
      if (this.match(6) || this.match(43))
        return this.tsParseSignatureMember("TSCallSignatureDeclaration", node);
      if (this.match(73)) {
        let id = this.startNode();
        return this.next(), this.match(6) || this.match(43) ? this.tsParseSignatureMember("TSConstructSignatureDeclaration", node) : (node.key = this.createIdentifier(id, "new"), this.tsParsePropertyOrMethodSignature(node, !1));
      }
      this.tsParseModifiers(IndexSignatureModifiers, void 0, node);
      let idx = this.tsTryParseIndexSignature(node);
      return idx || (super.parsePropertyName(node), !node.computed && node.key.type === "Identifier" && (node.key.name === "get" || node.key.name === "set") && tsTokenCanFollowModifier(this.state.type) && (node.kind = node.key.name, super.parsePropertyName(node), !this.match(6) && !this.match(43) && this.unexpected(null, 6)), this.tsParsePropertyOrMethodSignature(node, !!node.readonly));
    }
    tsParseTypeLiteral() {
      let node = this.startNode();
      return node.members = this.tsParseObjectTypeMembers(), this.finishNode(node, "TSTypeLiteral");
    }
    tsParseObjectTypeMembers() {
      this.expect(2);
      let members = this.tsParseList("TypeMembers", this.tsParseTypeMember);
      return this.expect(4), members;
    }
    tsIsStartOfMappedType() {
      return this.nextToken(), this.match(49) ? (this.nextToken(), this.isContextual(121)) : (this.isContextual(121) && this.nextToken(), !this.match(0) || (this.nextToken(), !this.tsIsIdentifier()) ? !1 : (this.nextToken(), this.match(54)));
    }
    tsParseMappedType() {
      let node = this.startNode();
      return this.expect(2), this.match(49) ? (node.readonly = this.state.value, this.next(), this.expectContextual(121)) : this.eatContextual(121) && (node.readonly = !0), this.expect(0), node.key = this.tsParseTypeParameterName(), node.constraint = this.tsExpectThenParseType(54), node.nameType = this.eatContextual(90) ? this.tsParseType() : null, this.expect(1), this.match(49) ? (node.optional = this.state.value, this.next(), this.expect(13)) : this.eat(13) && (node.optional = !0), node.typeAnnotation = this.tsTryParseType(), this.semicolon(), this.expect(4), this.finishNode(node, "TSMappedType");
    }
    tsParseTupleType() {
      let node = this.startNode();
      node.elementTypes = this.tsParseBracketedList("TupleElementTypes", this.tsParseTupleElementType, !0, !1);
      let seenOptionalElement = !1;
      return node.elementTypes.forEach((elementNode) => {
        let {
          type
        } = elementNode;
        seenOptionalElement && type !== "TSRestType" && type !== "TSOptionalType" && !(type === "TSNamedTupleMember" && elementNode.optional) && this.raise(TSErrors.OptionalTypeBeforeRequired, elementNode), seenOptionalElement ||= type === "TSNamedTupleMember" && elementNode.optional || type === "TSOptionalType";
      }), this.finishNode(node, "TSTupleType");
    }
    tsParseTupleElementType() {
      let restStartLoc = this.state.startLoc, rest = this.eat(17), {
        startLoc
      } = this.state, labeled, label, optional, type, chAfterWord = tokenIsKeywordOrIdentifier(this.state.type) ? this.lookaheadCharCode() : null;
      if (chAfterWord === 58)
        labeled = !0, optional = !1, label = this.parseIdentifier(!0), this.expect(10), type = this.tsParseType();
      else if (chAfterWord === 63) {
        optional = !0;
        let wordName = this.state.value, typeOrLabel = this.tsParseNonArrayType();
        this.lookaheadCharCode() === 58 ? (labeled = !0, label = this.createIdentifier(this.startNodeAt(startLoc), wordName), this.expect(13), this.expect(10), type = this.tsParseType()) : (labeled = !1, type = typeOrLabel, this.expect(13));
      } else
        type = this.tsParseType(), optional = this.eat(13), labeled = this.eat(10);
      if (labeled) {
        let labeledNode;
        label ? (labeledNode = this.startNodeAt(startLoc), labeledNode.optional = optional, labeledNode.label = label, labeledNode.elementType = type, this.eat(13) && (labeledNode.optional = !0, this.raise(TSErrors.TupleOptionalAfterType, this.state.lastTokStartLoc))) : (labeledNode = this.startNodeAt(startLoc), labeledNode.optional = optional, this.raise(TSErrors.InvalidTupleMemberLabel, type), labeledNode.label = type, labeledNode.elementType = this.tsParseType()), type = this.finishNode(labeledNode, "TSNamedTupleMember");
      } else if (optional) {
        let optionalTypeNode = this.startNodeAt(startLoc);
        optionalTypeNode.typeAnnotation = type, type = this.finishNode(optionalTypeNode, "TSOptionalType");
      }
      if (rest) {
        let restNode = this.startNodeAt(restStartLoc);
        restNode.typeAnnotation = type, type = this.finishNode(restNode, "TSRestType");
      }
      return type;
    }
    tsParseParenthesizedType() {
      let node = this.startNode();
      return this.expect(6), node.typeAnnotation = this.tsParseType(), this.expect(7), this.finishNode(node, "TSParenthesizedType");
    }
    tsParseFunctionOrConstructorType(type, abstract) {
      let node = this.startNode();
      return type === "TSConstructorType" && (node.abstract = !!abstract, abstract && this.next(), this.next()), this.tsInConditionalTypesContext(() => this.tsFillSignature(15, node)), this.finishNode(node, type);
    }
    tsParseLiteralTypeNode() {
      let node = this.startNode();
      switch (this.state.type) {
        case 134:
        case 135:
        case 133:
        case 81:
        case 82:
          node.literal = super.parseExprAtom();
          break;
        default:
          this.unexpected();
      }
      return this.finishNode(node, "TSLiteralType");
    }
    tsParseTemplateLiteralType() {
      let startLoc = this.state.startLoc, curElt = this.parseTemplateElement(!1), quasis = [curElt];
      if (curElt.tail) {
        let node = this.startNodeAt(startLoc), literal = this.startNodeAt(startLoc);
        return literal.expressions = [], literal.quasis = quasis, node.literal = this.finishNode(literal, "TemplateLiteral"), this.finishNode(node, "TSLiteralType");
      } else {
        let substitutions = [];
        for (; !curElt.tail; )
          substitutions.push(this.tsParseType()), this.readTemplateContinuation(), quasis.push(curElt = this.parseTemplateElement(!1));
        let node = this.startNodeAt(startLoc);
        return node.types = substitutions, node.quasis = quasis, this.finishNode(node, "TSTemplateLiteralType");
      }
    }
    parseTemplateSubstitution() {
      return this.state.inType ? this.tsParseType() : super.parseTemplateSubstitution();
    }
    tsParseThisTypeOrThisTypePredicate() {
      let thisKeyword = this.tsParseThisTypeNode();
      return this.isContextual(115) && !this.hasPrecedingLineBreak() ? this.tsParseThisTypePredicate(thisKeyword) : thisKeyword;
    }
    tsParseNonArrayType() {
      switch (this.state.type) {
        case 133:
        case 134:
        case 135:
        case 81:
        case 82:
          return this.tsParseLiteralTypeNode();
        case 49:
          if (this.state.value === "-") {
            let node = this.startNode(), nextToken = this.lookahead();
            nextToken.type !== 134 && nextToken.type !== 135 && this.unexpected();
            let unary = this.startNode();
            return this.next(), unary.operator = "-", unary.prefix = !0, unary.argument = nextToken.type === 134 ? this.parseNumericLiteral(this.state.value) : this.parseBigIntLiteral(this.state.value), node.literal = this.finishNode(unary, "UnaryExpression"), this.finishNode(node, "TSLiteralType");
          }
          break;
        case 74:
          return this.tsParseThisTypeOrThisTypePredicate();
        case 83:
          return this.tsParseTypeQuery();
        case 79:
          return this.tsParseImportType();
        case 2: {
          let next = this.nextTokenStart(), ch = this.input.charCodeAt(next);
          return (ch === 91 || ch === 43 || ch === 45 || ch === 114 && this.isUnparsedContextual(next, "readonly")) && this.tsTokenLookAhead(this.tsIsStartOfMappedType) ? this.tsParseMappedType() : this.tsParseTypeLiteral();
        }
        case 0:
          return this.tsParseTupleType();
        case 6:
          if (!(this.optionFlags & 2048)) {
            let startLoc = this.state.startLoc;
            this.next();
            let type = this.tsParseType();
            return this.expect(7), this.addExtra(type, "parenthesized", !0), this.addExtra(type, "parenStart", startLoc.index), type;
          }
          return this.tsParseParenthesizedType();
        case 21:
        case 20:
          return this.tsParseTemplateLiteralType();
        default: {
          let {
            type
          } = this.state;
          if (tokenIsIdentifier(type) || type === 84 || type === 80) {
            let nodeType = type === 84 ? "TSVoidKeyword" : type === 80 ? "TSNullKeyword" : keywordTypeFromName(this.state.value);
            if (nodeType !== void 0 && this.lookaheadCharCode() !== 46) {
              let node = this.startNode();
              return this.next(), this.finishNode(node, nodeType);
            }
            return this.tsParseTypeReference();
          }
        }
      }
      throw this.unexpected();
    }
    tsParseArrayTypeOrHigher() {
      let {
        startLoc
      } = this.state, type = this.tsParseNonArrayType();
      for (; !this.hasPrecedingLineBreak() && this.eat(0); )
        if (this.match(1)) {
          let node = this.startNodeAt(startLoc);
          node.elementType = type, this.expect(1), type = this.finishNode(node, "TSArrayType");
        } else {
          let node = this.startNodeAt(startLoc);
          node.objectType = type, node.indexType = this.tsParseType(), this.expect(1), type = this.finishNode(node, "TSIndexedAccessType");
        }
      return type;
    }
    tsParseTypeOperator() {
      let node = this.startNode(), operator = this.state.value;
      return this.next(), node.operator = operator, node.typeAnnotation = this.tsParseTypeOperatorOrHigher(), operator === "readonly" && this.tsCheckTypeAnnotationForReadOnly(node), this.finishNode(node, "TSTypeOperator");
    }
    tsCheckTypeAnnotationForReadOnly(node) {
      switch (node.typeAnnotation.type) {
        case "TSTupleType":
        case "TSArrayType":
          return;
        default:
          this.raise(TSErrors.UnexpectedReadonly, node);
      }
    }
    tsParseInferType() {
      let node = this.startNode();
      this.expectContextual(114);
      let typeParameter = this.startNode();
      return typeParameter.name = this.tsParseTypeParameterName(), typeParameter.constraint = this.match(77) ? this.tsTryParse(this.tsParseConstraintForInferType) : void 0, node.typeParameter = this.finishNode(typeParameter, "TSTypeParameter"), this.finishNode(node, "TSInferType");
    }
    tsParseConstraintForInferType() {
      this.next();
      let constraint = this.tsInConditionalTypesContext(this.tsParseType, !0);
      if (this.state.inDisallowConditionalTypesContext || !this.match(13))
        return constraint;
    }
    tsParseTypeOperatorOrHigher() {
      return tokenIsTSTypeOperator(this.state.type) && !this.state.containsEsc ? this.tsParseTypeOperator() : this.isContextual(114) ? this.tsParseInferType() : this.tsInConditionalTypesContext(this.tsParseArrayTypeOrHigher);
    }
    tsParseUnionOrIntersectionType(kind2, parseConstituentType, operator) {
      let startLoc = this.state.startLoc, hasLeadingOperator = this.eat(operator), first = parseConstituentType.call(this);
      if (!hasLeadingOperator && !this.match(operator))
        return first;
      let node = this.startNodeAt(startLoc), types2 = [first];
      for (; this.eat(operator); ) types2.push(parseConstituentType.call(this));
      return node.types = types2, this.finishNode(node, kind2);
    }
    tsParseIntersectionTypeOrHigher() {
      return this.tsParseUnionOrIntersectionType("TSIntersectionType", this.tsParseTypeOperatorOrHigher, 41);
    }
    tsParseUnionTypeOrHigher() {
      return this.tsParseUnionOrIntersectionType("TSUnionType", this.tsParseIntersectionTypeOrHigher, 39);
    }
    tsIsStartOfFunctionType() {
      if (this.match(43))
        return !0;
      if (!this.match(6)) return !1;
      let ch = this.lookaheadCharCode();
      return ch === 41 ? !0 : ch < 128 && !isIdentifierStart(ch) && ch !== 92 && ch !== 46 && ch !== 123 && ch !== 91 && ch !== 37 ? !1 : this.tsLookAhead(this.tsIsUnambiguouslyStartOfFunctionType);
    }
    tsSkipParameterStart() {
      if (tokenIsIdentifier(this.state.type) || this.match(74))
        return this.next(), !0;
      let isObjectPattern = this.match(2);
      if (isObjectPattern || this.match(0)) {
        isObjectPattern || this.next();
        let {
          errors
        } = this.state, previousErrorCount = errors.length, scopeStacksSnapshot = this.snapshotScopeStacks();
        try {
          return isObjectPattern ? this.parseObjectLike(4, !0) : super.parseBindingList(1, 93, 1), errors.length === previousErrorCount;
        } catch {
          return this.restoreScopeStacks(scopeStacksSnapshot), !1;
        }
      }
      return !1;
    }
    tsIsUnambiguouslyStartOfFunctionType() {
      return this.next(), !!(this.match(7) || this.match(17) || this.tsSkipParameterStart() && (this.match(10) || this.match(8) || this.match(13) || this.match(25) || this.match(7) && (this.next(), this.match(15))));
    }
    tsParseTypeOrTypePredicateAnnotation(returnToken) {
      return this.tsInType(() => {
        let t = this.startNode();
        this.expect(returnToken);
        let startLoc = this.state.startLoc, asserts = this.match(108) && !!this.tsTryParse(this.tsParseTypePredicateAsserts);
        if (asserts && this.match(74)) {
          let node2 = this.startNodeAt(startLoc), thisTypePredicate = this.tsParseThisTypeOrThisTypePredicate();
          return thisTypePredicate.type === "TSThisType" ? (node2.parameterName = thisTypePredicate, node2.asserts = !0, node2.typeAnnotation = null, thisTypePredicate = this.finishNode(node2, "TSTypePredicate")) : (this.resetStartLocationFromNode(thisTypePredicate, node2), thisTypePredicate.asserts = !0), t.typeAnnotation = thisTypePredicate, this.finishNode(t, "TSTypeAnnotation");
        }
        let typePredicateVariable;
        if (this.match(132) ? typePredicateVariable = this.tsTryParse(this.tsParseTypePredicatePrefix) : this.tsIsIdentifier() && this.isUnparsedContextual(this.nextTokenInLineStart(), "is") && (typePredicateVariable = this.tsParseTypePredicatePrefix()), !typePredicateVariable) {
          if (!asserts)
            return this.tsParseTypeAnnotation(!1, t);
          let node2 = this.startNodeAt(startLoc);
          return node2.parameterName = this.parseIdentifier(), node2.asserts = asserts, node2.typeAnnotation = null, t.typeAnnotation = this.finishNode(node2, "TSTypePredicate"), this.finishNode(t, "TSTypeAnnotation");
        }
        let node = this.startNodeAt(startLoc), type = this.tsParseTypeAnnotation(!1);
        return node.parameterName = typePredicateVariable, node.typeAnnotation = type, node.asserts = asserts, t.typeAnnotation = this.finishNode(node, "TSTypePredicate"), this.finishNode(t, "TSTypeAnnotation");
      });
    }
    tsTryParseTypeOrTypePredicateAnnotation() {
      if (this.match(10))
        return this.tsParseTypeOrTypePredicateAnnotation(10);
    }
    tsTryParseTypeAnnotation() {
      if (this.match(10))
        return this.tsParseTypeAnnotation();
    }
    tsTryParseType() {
      return this.tsEatThenParseType(10);
    }
    tsParseTypePredicatePrefix() {
      let id = this.parseIdentifier();
      if (this.isContextual(115) && !this.hasPrecedingLineBreak())
        return this.next(), id;
    }
    tsParseTypePredicateAsserts() {
      if (this.state.type !== 108)
        return !1;
      let containsEsc = this.state.containsEsc;
      return this.next(), !tokenIsIdentifier(this.state.type) && !this.match(74) ? !1 : (containsEsc && this.raise(Errors.InvalidEscapedReservedWord, this.state.lastTokStartLoc, {
        reservedWord: "asserts"
      }), !0);
    }
    tsParseTypeAnnotation(eatColon = !0, t = this.startNode()) {
      return this.tsInType(() => {
        eatColon && this.expect(10), t.typeAnnotation = this.tsParseType();
      }), this.finishNode(t, "TSTypeAnnotation");
    }
    tsParseType() {
      assert(this.state.inType);
      let type = this.tsParseNonConditionalType();
      if (this.state.inDisallowConditionalTypesContext || this.hasPrecedingLineBreak() || !this.eat(77))
        return type;
      let node = this.startNodeAtNode(type);
      return node.checkType = type, node.extendsType = this.tsInConditionalTypesContext(this.tsParseNonConditionalType, !0), this.expect(13), node.trueType = this.tsParseType(), this.expect(10), node.falseType = this.tsParseType(), this.finishNode(node, "TSConditionalType");
    }
    isAbstractConstructorSignature() {
      return this.isContextual(123) && this.isLookaheadContextual("new");
    }
    tsParseNonConditionalType() {
      return this.tsIsStartOfFunctionType() ? this.tsParseFunctionOrConstructorType("TSFunctionType") : this.match(73) ? this.tsParseFunctionOrConstructorType("TSConstructorType") : this.isAbstractConstructorSignature() ? this.tsParseFunctionOrConstructorType("TSConstructorType", !0) : this.tsParseUnionTypeOrHigher();
    }
    tsParseTypeAssertion() {
      this.getPluginOption("typescript", "disallowAmbiguousJSXLike") && this.raise(TSErrors.ReservedTypeAssertion, this.state.startLoc);
      let node = this.startNode();
      return node.typeAnnotation = this.tsInType(() => (this.next(), this.match(71) ? this.tsParseTypeReference() : this.tsParseType())), this.expect(44), this.state.canStartArrow = !1, node.expression = this.parseMaybeUnary(), this.finishNode(node, "TSTypeAssertion");
    }
    tsParseHeritageClause(token) {
      let originalStartLoc = this.state.startLoc, delimitedList = this.tsParseDelimitedList("HeritageClauseElement", () => {
        let expression = (this.state.canStartArrow = !1, super.parseExprSubscripts());
        tsIsEntityName(expression) || this.raise(TSErrors.InvalidHeritageClauseType, expression.start, {
          token
        });
        let nodeType = token === "extends" ? "TSInterfaceHeritage" : "TSClassImplements";
        if (expression.type === "TSInstantiationExpression")
          return expression.type = nodeType, expression;
        let node = this.startNodeAtNode(expression);
        return node.expression = expression, (this.match(43) || this.match(47)) && (node.typeArguments = this.tsParseTypeArgumentsInExpression()), this.finishNode(node, nodeType);
      });
      return delimitedList.length || this.raise(TSErrors.EmptyHeritageClauseType, originalStartLoc, {
        token
      }), delimitedList;
    }
    tsParseInterfaceDeclaration(node, properties = {}) {
      if (this.hasFollowingLineBreak()) return null;
      this.expectContextual(128), properties.declare && (node.declare = !0), tokenIsIdentifier(this.state.type) ? (node.id = this.parseIdentifier(), this.declareNameFromIdentifier(node.id, 130)) : (node.id = null, this.raise(TSErrors.MissingInterfaceName, this.state.startLoc)), node.typeParameters = this.tsTryParseTypeParameters(parseInOutConstTypeParameter), this.eat(77) && (node.extends = this.tsParseHeritageClause("extends"));
      let body = this.startNode();
      return body.body = this.tsInType(this.tsParseObjectTypeMembers), node.body = this.finishNode(body, "TSInterfaceBody"), this.finishNode(node, "TSInterfaceDeclaration");
    }
    tsParseTypeAliasDeclaration(node) {
      return node.id = this.parseIdentifier(), this.declareNameFromIdentifier(node.id, 2), node.typeAnnotation = this.tsInType(() => {
        if (node.typeParameters = this.tsTryParseTypeParameters(parseInOutTypeParameter), this.expect(25), this.isContextual(113) && this.lookaheadCharCode() !== 46) {
          let node2 = this.startNode();
          return this.next(), this.finishNode(node2, "TSIntrinsicKeyword");
        }
        return this.tsParseType();
      }), this.semicolon(), this.finishNode(node, "TSTypeAliasDeclaration");
    }
    tsInTopLevelContext(cb) {
      if (this.curContext() !== types.brace) {
        let oldContext = this.state.context;
        this.state.context = [oldContext[0]];
        try {
          return cb();
        } finally {
          this.state.context = oldContext;
        }
      } else
        return cb();
    }
    tsInType(cb) {
      let oldInType = this.state.inType;
      this.state.inType = !0;
      try {
        return cb.call(this);
      } finally {
        this.state.inType = oldInType;
      }
    }
    tsInConditionalTypesContext(cb, disallow = !1) {
      let wasDisallowed = this.state.inDisallowConditionalTypesContext;
      this.state.inDisallowConditionalTypesContext = disallow;
      try {
        return cb.call(this);
      } finally {
        this.state.inDisallowConditionalTypesContext = wasDisallowed;
      }
    }
    tsEatThenParseType(token) {
      if (this.match(token))
        return this.tsNextThenParseType();
    }
    tsExpectThenParseType(token) {
      return this.tsInType(() => (this.expect(token), this.tsParseType()));
    }
    tsNextThenParseType() {
      return this.tsInType(() => (this.next(), this.tsParseType()));
    }
    tsParseEnumMember() {
      let node = this.startNode();
      return node.id = this.match(133) ? super.parseStringLiteral(this.state.value) : this.parseIdentifier(!0), this.eat(25) && (node.initializer = super.parseMaybeAssignAllowIn()), this.finishNode(node, "TSEnumMember");
    }
    tsParseEnumDeclaration(node, properties = {}) {
      return properties.const && (node.const = !0), properties.declare && (node.declare = !0), this.expectContextual(125), node.id = this.parseIdentifier(), this.checkIdentifier(node.id, node.const ? 8971 : 8459), node.body = this.tsParseEnumBody(), this.finishNode(node, "TSEnumDeclaration");
    }
    tsParseEnumBody() {
      let node = this.startNode();
      return this.expect(2), node.members = this.tsParseDelimitedList("EnumMembers", this.tsParseEnumMember), this.expect(4), this.finishNode(node, "TSEnumBody");
    }
    tsParseModuleBlock(flags) {
      let node = this.startNode();
      this.scope.enter(flags), this.expect(2), super.parseBlockOrModuleBlockBody(node.body = [], void 0, !0, 4), this.next();
      let {
        scopeStack
      } = this.scope, blockScope = scopeStack[scopeStack.length - 1];
      if (this.scope.exit(), blockScope.deferredExports)
        for (let id of blockScope.deferredExports)
          !blockScope.tsNames.has(id.name) && !blockScope.names.has(id.name) && this.scope.checkLocalExport(id);
      return this.finishNode(node, "TSModuleBlock");
    }
    tsParseNamespaceDeclaration(node) {
      return node.id = this.tsParseEntityName(0), node.id.type === "Identifier" && this.checkIdentifier(node.id, 1024), this.prodParam.enter(0), node.body = this.tsParseModuleBlock(2048), this.prodParam.exit(), this.finishNode(node, "TSModuleDeclaration");
    }
    tsParseAmbientExternalModuleDeclaration(node) {
      let isGlobal = this.isContextual(111);
      if (isGlobal)
        node.kind = "global", node.id = this.parseIdentifier();
      else {
        node.kind = "module";
        let {
          type,
          value
        } = this.state;
        type === 133 ? node.id = super.parseStringLiteral(value) : tokenIsIdentifier(type) ? (this.raise(TSErrors.InlineModuleDeclarationMustUseString, this.state.startLoc), node.id = this.tsParseEntityName(0)) : type === 2 ? this.raise(TSErrors.EmptyNamespaceName, this.state.startLoc) : (this.raise(TSErrors.InvalidNamespaceName, this.state.startLoc, value), node.id = super.parseExprAtom());
      }
      return this.match(2) ? (this.prodParam.enter(0), node.body = this.tsParseModuleBlock(isGlobal ? 4096 : 1024), this.prodParam.exit()) : this.semicolon(), this.finishNode(node, "TSModuleDeclaration");
    }
    tsParseImportEqualsDeclaration(node, maybeDefaultIdentifier, bindingType = 4096) {
      node.id = maybeDefaultIdentifier || this.parseIdentifier(), this.checkIdentifier(node.id, bindingType), this.expect(25);
      let moduleReference = this.tsParseModuleReference();
      return node.importKind === "type" && moduleReference.type !== "TSExternalModuleReference" && this.raise(TSErrors.ImportAliasHasImportType, moduleReference), node.moduleReference = moduleReference, this.semicolon(), this.finishNode(node, "TSImportEqualsDeclaration");
    }
    tsIsExternalModuleReference() {
      return this.isContextual(118) && this.lookaheadCharCode() === 40;
    }
    tsParseModuleReference() {
      return this.tsIsExternalModuleReference() ? this.tsParseExternalModuleReference() : this.tsParseEntityName(0);
    }
    tsParseExternalModuleReference() {
      let node = this.startNode();
      return this.expectContextual(118), this.expect(6), this.match(133) || this.unexpected(), node.expression = super.parseExprAtom(), this.expect(7), this.sawUnambiguousESM = !0, this.finishNode(node, "TSExternalModuleReference");
    }
    tsTokenLookAhead(f) {
      let state = this.state, wasLookahead = this.isLookahead;
      this.state = this.createLookaheadState(state), this.isLookahead = !0;
      try {
        return f.call(this);
      } finally {
        this.isLookahead = wasLookahead, this.state = state;
      }
    }
    tsLookAhead(f) {
      let state = this.state.clone(), res = f.call(this);
      return this.state = state, res;
    }
    tsTryParseAndCatch(f) {
      let result = this.tryParse((abort) => f() || abort());
      if (!(result.aborted || !result.node))
        return result.error && (this.state = result.failState), result.node;
    }
    tsTryParse(f) {
      let state = this.state.clone(), result = f.call(this);
      if (result !== void 0 && result !== !1)
        return result;
      this.state = state;
    }
    tsTryParseDeclare(node) {
      if (this.isLineTerminator())
        return;
      let startType = this.state.type;
      return this.tsInAmbientContext(() => {
        switch (startType) {
          case 64:
            return node.declare = !0, super.parseFunctionStatement(node, !1, 2);
          case 76:
            return node.declare = !0, this.parseClass(node, !0, !1);
          case 125:
            return this.tsParseEnumDeclaration(node, {
              declare: !0
            });
          case 111:
            return this.tsParseAmbientExternalModuleDeclaration(node);
          case 97:
            if (this.state.containsEsc)
              return;
          case 71:
          case 70:
            return !this.match(71) || !this.isLookaheadContextual("enum") ? (node.declare = !0, this.parseVarStatement(node, this.state.value, !0)) : (this.expect(71), this.tsParseEnumDeclaration(node, {
              const: !0,
              declare: !0
            }));
          case 106:
            if (this.isUsing())
              return this.raise(TSErrors.InvalidModifierOnUsingDeclaration, this.state.startLoc, "declare"), node.declare = !0, this.parseVarStatement(node, "using", !0);
            break;
          case 93:
            if (this.isAwaitUsing())
              return this.raise(TSErrors.InvalidModifierOnAwaitUsingDeclaration, this.state.startLoc, "declare"), node.declare = !0, this.next(), this.parseVarStatement(node, "await using", !0);
            break;
          case 128: {
            let result = this.tsParseInterfaceDeclaration(node, {
              declare: !0
            });
            if (result) return result;
          }
          default:
            if (tokenIsIdentifier(startType))
              return this.tsParseDeclaration(node, this.state.type, !0, null);
        }
      });
    }
    tsTryParseExportDeclaration() {
      return this.tsParseDeclaration(this.startNode(), this.state.type, !0, null);
    }
    tsParseDeclaration(node, type, next, decorators) {
      switch (type) {
        case 123:
          if (this.tsCheckLineTerminator(next) && (this.match(76) || tokenIsIdentifier(this.state.type)))
            return this.tsParseAbstractDeclaration(node, decorators);
          break;
        case 126:
          if (this.tsCheckLineTerminator(next))
            return this.tsParseAmbientExternalModuleDeclaration(node);
          break;
        case 127:
          if (this.tsCheckLineTerminator(next) && tokenIsIdentifier(this.state.type))
            return node.kind = "namespace", this.tsParseNamespaceDeclaration(node);
          break;
        case 129:
          if (this.tsCheckLineTerminator(next) && tokenIsIdentifier(this.state.type))
            return this.tsParseTypeAliasDeclaration(node);
          break;
      }
    }
    tsCheckLineTerminator(next) {
      return next ? this.hasFollowingLineBreak() ? !1 : (this.next(), !0) : !this.isLineTerminator();
    }
    tsTryParseGenericAsyncArrowFunction(startLoc) {
      if (!this.match(43)) return;
      let res = this.tsTryParseAndCatch(() => {
        let node = this.startNodeAt(startLoc);
        node.typeParameters = this.tsParseTypeParameters(parseConstTypeParameter), super.parseFunctionParams(node), node.returnType = this.tsTryParseTypeOrTypePredicateAnnotation();
        let arrowStartPos = this.offsetToSourcePos(startLoc.index);
        return node.returnType && this.match(15) && this.tsIsArrowReturnTypeRestrictedAt(arrowStartPos) && this.tsArrowReturnTypeAt.set(arrowStartPos, node.returnType.start), this.expect(15), node;
      });
      if (!res) return;
      let startPos = this.offsetToSourcePos(startLoc.index), parse3 = () => res.returnType && this.tsIsArrowReturnTypeRestrictedAt(startPos) ? this.tsParseWithDeferredArrowErrors(() => super.parseArrowExpression(res, null, !0)) : super.parseArrowExpression(res, null, !0);
      return this.tsIsArrowReturnTypeRestrictedAt(startPos) ? this.tsParseWithRestrictedArrowReturnType(parse3, this.hasPlugin("jsx") || this.state.tsArrowReturnTypeAllowed) : parse3();
    }
    tsParseTypeArgumentsInExpression() {
      if (this.reScan_lt() === 43)
        return this.tsParseTypeArguments();
    }
    tsParseTypeArguments() {
      let node = this.startNode();
      return node.params = this.tsInType(() => this.tsInTopLevelContext(() => (this.expect(43), this.tsParseDelimitedList("TypeParametersOrArguments", this.tsParseType)))), node.params.length === 0 ? this.raise(TSErrors.EmptyTypeArguments, node) : !this.state.inType && this.curContext() === types.brace && this.reScan_lt_gt(), this.expect(44), this.finishNode(node, "TSTypeParameterInstantiation");
    }
    tsIsDeclarationStart() {
      return tokenIsTSDeclarationStart(this.state.type);
    }
    isExportDefaultSpecifier() {
      return this.tsIsDeclarationStart() ? !1 : super.isExportDefaultSpecifier();
    }
    parseBindingElement(flags, decorators) {
      let startLoc = decorators.length ? null : this.state.startLoc, modified = {};
      this.tsParseModifiers(BindingElementModifiers, void 0, modified);
      let accessibility = modified.accessibility, override = modified.override, readonly = modified.readonly;
      !(flags & 4) && (accessibility || readonly || override) && this.raise(TSErrors.UnexpectedParameterModifier, startLoc || decorators[0]);
      let startLoc2 = this.state.startLoc, left = this.parseMaybeDefault(startLoc2);
      flags & 2 && this.parseFunctionParamType(left);
      let elt = this.parseMaybeDefault(startLoc2, left);
      if (accessibility || readonly || override) {
        let pp = startLoc ? this.startNodeAt(startLoc) : this.startNodeAtNode(decorators[0]);
        return decorators.length && (pp.decorators = decorators), accessibility && (pp.accessibility = accessibility), readonly && (pp.readonly = readonly), override && (pp.override = override), elt.type !== "Identifier" && elt.type !== "AssignmentPattern" && this.raise(TSErrors.UnsupportedParameterPropertyKind, startLoc || decorators[0]), pp.parameter = elt, this.finishNode(pp, "TSParameterProperty");
      }
      return decorators.length && (left.decorators = decorators), elt;
    }
    isSimpleParameter(node) {
      return node.type === "TSParameterProperty" && super.isSimpleParameter(node.parameter) || super.isSimpleParameter(node);
    }
    tsDisallowOptionalPattern(node) {
      for (let param of node.params)
        param.type !== "Identifier" && param.optional && !this.state.isAmbientContext && this.raise(TSErrors.PatternIsOptional, param);
    }
    setArrowFunctionParameters(node, params, trailingCommaLoc) {
      super.setArrowFunctionParameters(node, params, trailingCommaLoc), this.tsDisallowOptionalPattern(node);
    }
    parseFunctionBodyAndFinish(node, type, isMethod = !1) {
      this.match(10) && (node.returnType = this.tsParseTypeOrTypePredicateAnnotation(10));
      let bodilessType = type === "FunctionDeclaration" ? "TSDeclareFunction" : type === "ClassMethod" || type === "ClassPrivateMethod" ? "TSDeclareMethod" : void 0;
      if (bodilessType && !this.match(2) && this.isLineTerminator()) {
        if (bodilessType === "TSDeclareMethod" && node.kind === "constructor")
          for (let param of node.params)
            param.type === "TSParameterProperty" ? this.raise(TSErrors.UnexpectedParameterModifier, param) : param.type === "AssignmentPattern" && this.raise(TSErrors.UnexpectedParameterInitializer, param);
        else
          for (let param of node.params)
            param.type === "AssignmentPattern" && this.raise(TSErrors.UnexpectedParameterInitializer, param);
        return this.finishNode(node, bodilessType);
      }
      return bodilessType && this.state.isAmbientContext && (this.raise(TSErrors.DeclareFunctionHasImplementation, this.state.startLoc), bodilessType === "TSDeclareFunction" && node.declare) ? super.parseFunctionBodyAndFinish(node, bodilessType, isMethod) : (this.tsDisallowOptionalPattern(node), super.parseFunctionBodyAndFinish(node, type, isMethod));
    }
    registerFunctionStatementId(node) {
      !node.body && node.id ? this.checkIdentifier(node.id, 1024) : super.registerFunctionStatementId(node);
    }
    tsCheckForInvalidTypeCasts(items) {
      items.forEach((node) => {
        node?.type === "TSTypeCastExpression" && this.raise(TSErrors.UnexpectedTypeAnnotation, node.typeAnnotation);
      });
    }
    toReferencedList(exprList, isInParens) {
      return this.tsCheckForInvalidTypeCasts(exprList), exprList;
    }
    parseArrayLike(close, refExpressionErrors) {
      let node = super.parseArrayLike(close, refExpressionErrors);
      return node.type === "ArrayExpression" && this.tsCheckForInvalidTypeCasts(node.elements), node;
    }
    parseSubscript(base, startLoc, noCalls, state) {
      if (!this.hasPrecedingLineBreak() && this.match(31)) {
        this.state.canStartJSXElement = !1, this.next();
        let nonNullExpression = this.startNodeAt(startLoc);
        return nonNullExpression.expression = base, this.finishNode(nonNullExpression, "TSNonNullExpression");
      }
      let isOptionalCall = !1;
      if (this.match(14) && this.lookaheadCharCode() === 60) {
        if (noCalls)
          return state.stop = !0, base;
        state.optionalChainMember = isOptionalCall = !0, this.next();
      }
      if (this.match(43) || this.match(47)) {
        let missingParenErrorLoc, parsingAsyncArrow = !0, parseAttempt = () => {
          if (!noCalls && this.atPossibleAsyncArrow(base)) {
            let asyncArrowFn = this.tsTryParseGenericAsyncArrowFunction(startLoc);
            if (asyncArrowFn)
              return state.stop = !0, asyncArrowFn;
          }
          parsingAsyncArrow = !1;
          let typeArguments = this.tsParseTypeArgumentsInExpression();
          if (!typeArguments) return;
          if (isOptionalCall && !this.match(6)) {
            missingParenErrorLoc = this.state.curPosition();
            return;
          }
          if (tokenIsTemplate(this.state.type)) {
            let result2 = super.parseTaggedTemplateExpression(base, startLoc, state);
            return result2.typeArguments = typeArguments, result2;
          }
          if (!noCalls && this.eat(6)) {
            let node2 = this.startNodeAt(startLoc);
            return node2.callee = base, node2.arguments = this.parseCallExpressionArguments(), this.tsCheckForInvalidTypeCasts(node2.arguments), node2.typeArguments = typeArguments, state.optionalChainMember && (node2.optional = isOptionalCall), this.finishCallExpression(node2, state.optionalChainMember);
          }
          let tokenType = this.state.type;
          if (tokenType === 44 || tokenType === 48 || tokenType !== 6 && tokenType !== 90 && tokenType !== 119 && tokenCanStartExpression(tokenType) && !this.hasPrecedingLineBreak())
            return;
          let node = this.startNodeAt(startLoc);
          return node.expression = base, node.typeArguments = typeArguments, this.finishNode(node, "TSInstantiationExpression");
        }, attempt = this.tryParse((abort) => parseAttempt() || abort());
        if (attempt.thrown && parsingAsyncArrow && this.tsShouldKeepArrowErrorAt(attempt.error, this.offsetToSourcePos(startLoc.index)))
          throw attempt.error;
        let result = attempt.node;
        if (result && attempt.error && (this.state = attempt.failState), missingParenErrorLoc && this.unexpected(missingParenErrorLoc, 6), result)
          return result.type === "TSInstantiationExpression" && ((this.match(12) || this.match(14) && this.lookaheadCharCode() !== 40) && this.raise(TSErrors.InvalidPropertyAccessAfterInstantiationExpression, this.state.startLoc), !this.match(12) && !this.match(14) && (result.expression = super.stopParseSubscript(base, state))), result;
      }
      return super.parseSubscript(base, startLoc, noCalls, state);
    }
    parseNewCallee(node) {
      super.parseNewCallee(node);
      let {
        callee
      } = node;
      callee.type === "TSInstantiationExpression" && !callee.extra?.parenthesized && (node.typeArguments = callee.typeArguments, node.callee = callee.expression);
    }
    parseExprOpSuffix(left, leftStartLoc, minPrec) {
      let isSatisfies;
      if (tokenOperatorPrecedence(54) > minPrec && !this.hasPrecedingLineBreak() && (this.isContextual(90) || (isSatisfies = this.isContextual(119)))) {
        let node = this.startNodeAt(leftStartLoc);
        node.expression = left, node.typeAnnotation = this.tsInType(() => (this.next(), this.match(71) ? (isSatisfies && this.raise(Errors.UnexpectedKeyword, this.state.startLoc, {
          keyword: "const"
        }), this.tsParseTypeReference()) : this.tsParseType()));
        let result = this.finishNode(node, isSatisfies ? "TSSatisfiesExpression" : "TSAsExpression");
        return this.reScan_lt_gt(), result;
      }
      return super.parseExprOpSuffix(left, leftStartLoc, minPrec);
    }
    checkReservedWord(word, startLoc, checkKeywords, isBinding) {
      this.state.isAmbientContext || super.checkReservedWord(word, startLoc, checkKeywords, isBinding);
    }
    checkDuplicateExports() {
    }
    isPotentialImportPhase(isExport) {
      if (super.isPotentialImportPhase(isExport)) return !0;
      if (this.isContextual(129)) {
        let ch = this.lookaheadCharCode();
        return isExport ? ch === 123 || ch === 42 : ch !== 61;
      }
      return !isExport && this.isContextual(83);
    }
    applyImportPhase(node, isExport, phase, loc) {
      super.applyImportPhase(node, isExport, phase, loc), isExport ? node.exportKind = phase === "type" ? "type" : "value" : node.importKind = phase === "type" || phase === "typeof" ? phase : "value";
    }
    parseImport(node) {
      if (this.match(133))
        return node.importKind = "value", this.scope.inTSNamespace && this.raise(TSErrors.ImportInTSNamespace, node), super.parseImport(node);
      let importNode;
      if (tokenIsIdentifier(this.state.type) && this.lookaheadCharCode() === 61) {
        node.importKind = "value";
        let result = this.tsParseImportEqualsDeclaration(node);
        return this.scope.inTSNamespace && result.moduleReference.type === "TSExternalModuleReference" && this.raise(TSErrors.ImportInTSNamespace, node), result;
      } else if (this.isContextual(129)) {
        let maybeDefaultIdentifier = this.parseMaybeImportPhase(node, !1);
        if (this.lookaheadCharCode() === 61)
          return this.scope.inTSNamespace && this.raise(TSErrors.ImportInTSNamespace, node), this.tsParseImportEqualsDeclaration(node, maybeDefaultIdentifier);
        importNode = super.parseImportSpecifiersAndAfter(node, maybeDefaultIdentifier);
      } else
        importNode = super.parseImport(node);
      return importNode.importKind === "type" && importNode.specifiers.length > 1 && importNode.specifiers[0].type === "ImportDefaultSpecifier" ? this.raise(TSErrors.TypeImportCannotSpecifyDefaultAndNamed, importNode) : this.scope.inTSNamespace && this.raise(TSErrors.ImportInTSNamespace, importNode), importNode;
    }
    parseExport(node, decorators) {
      if (this.match(79)) {
        let nodeImportEquals = this.startNode();
        this.next();
        let maybeDefaultIdentifier = null;
        this.isContextual(129) && this.isPotentialImportPhase(!1) ? maybeDefaultIdentifier = this.parseMaybeImportPhase(nodeImportEquals, !1) : nodeImportEquals.importKind = "value";
        let declaration = this.tsParseImportEqualsDeclaration(nodeImportEquals, maybeDefaultIdentifier, 5120);
        return node.attributes = [], node.declaration = declaration, node.exportKind = "value", node.source = null, node.specifiers = [], this.finishNode(node, "ExportNamedDeclaration");
      } else if (this.eat(25)) {
        let assign = node;
        return assign.expression = super.parseExpression(), this.semicolon(), this.sawUnambiguousESM = !0, this.scope.inTSNamespace && this.raise(TSErrors.ExportAssignmentInTSNamespace, assign), this.finishNode(assign, "TSExportAssignment");
      } else if (this.eatContextual(90)) {
        let decl = node;
        return this.expectContextual(127), decl.id = this.parseIdentifier(), this.checkIdentifier(decl.id, 8201), this.semicolon(), this.scope.inTSNamespace && this.raise(TSErrors.NamespaceExportInTSNamespace, decl), this.finishNode(decl, "TSNamespaceExportDeclaration");
      } else {
        let result = super.parseExport(node, decorators);
        return this.scope.inTSNamespace && (result.type !== "ExportNamedDeclaration" || result.source || !result.declaration && !this.state.isAmbientContext) && this.raise(TSErrors.ExportInTSNamespace, result), result;
      }
    }
    isAbstractClass() {
      return this.isContextual(123) && this.isLookaheadContextual("class");
    }
    parseExportDefaultExpression() {
      if (this.isAbstractClass()) {
        let cls = this.startNode();
        return this.next(), cls.abstract = !0, this.parseClass(cls, !0, !0);
      }
      if (this.match(128)) {
        let result = this.tsParseInterfaceDeclaration(this.startNode());
        if (result) return result;
      }
      return super.parseExportDefaultExpression();
    }
    parseVarStatement(node, kind2, allowMissingInitializer = !1) {
      let {
        isAmbientContext
      } = this.state, declaration = super.parseVarStatement(node, kind2, allowMissingInitializer || isAmbientContext);
      if (isAmbientContext && !node.declare && (kind2 === "using" || kind2 === "await using"))
        return this.raiseOverwrite(TSErrors.UsingDeclarationInAmbientContext, node, kind2), declaration;
      for (let declarator of declaration.declarations) {
        let {
          id,
          init,
          definite
        } = declarator;
        definite && (init ? this.raise(TSErrors.DeclaratorDefiniteAssertionWithInitializer, id) : id.typeAnnotation || this.raise(TSErrors.DeclaratorDefiniteAssertionRequiresTypeAnnotation, id)), isAmbientContext && init && (kind2 === "var" || kind2 === "let" || id.typeAnnotation ? this.raise(TSErrors.InitializerNotAllowedInAmbientContext, init) : isValidAmbientConstInitializer(init, this.hasPlugin("estree")) || this.raise(TSErrors.ConstInitializerMustBeStringOrNumericLiteralOrLiteralEnumReference, init));
      }
      return declaration;
    }
    parseStatementContent(flags, decorators) {
      let allowDeclaration = !!(flags & 2);
      if (!this.state.containsEsc)
        switch (this.state.type) {
          case 71: {
            if (this.isLookaheadContextual("enum")) {
              let node = this.startNode();
              return this.next(), this.tsParseEnumDeclaration(node, {
                const: !0
              });
            }
            break;
          }
          case 123:
          case 124: {
            if (this.nextTokenIsIdentifierAndNotTSRelationalOperatorOnSameLine()) {
              let token = this.state.type, node = this.startNode();
              this.next();
              let declaration = token === 124 ? this.tsTryParseDeclare(node) : this.tsParseAbstractDeclaration(node, decorators);
              return declaration ? (token === 124 && (declaration.declare = !0), declaration) : (node.expression = this.createIdentifier(this.startNodeAtNode(node), token === 124 ? "declare" : "abstract"), this.semicolon(!1), this.finishNode(node, "ExpressionStatement"));
            }
            break;
          }
          case 125:
            return this.tsParseEnumDeclaration(this.startNode());
          case 111: {
            if (this.lookaheadCharCode() === 123) {
              let node = this.startNode();
              return this.tsParseAmbientExternalModuleDeclaration(node);
            }
            break;
          }
          case 128: {
            let result = this.tsParseInterfaceDeclaration(this.startNode());
            if (result)
              return allowDeclaration || this.raise(TSErrors.UnexpectedTypeDeclaration, result, "interface"), result;
            break;
          }
          case 126: {
            if (this.nextTokenIsStringLiteralOnSameLine()) {
              let node = this.startNode();
              return this.next(), this.tsParseDeclaration(node, 126, !1, decorators);
            } else if (this.nextTokenIsIdentifierOnSameLine()) {
              this.raise(TSErrors.InlineModuleDeclarationMustUseString, this.state.startLoc);
              let node = this.startNode();
              return this.next(), this.tsParseDeclaration(node, 127, !1, decorators);
            }
            break;
          }
          case 127: {
            if (this.nextTokenIsIdentifierOnSameLine()) {
              let node = this.startNode();
              return this.next(), this.tsParseDeclaration(node, 127, !1, decorators);
            }
            break;
          }
          case 129: {
            if (this.nextTokenIsIdentifierOnSameLine()) {
              let node = this.startNode();
              return allowDeclaration || this.raise(TSErrors.UnexpectedTypeDeclaration, node, "type"), this.next(), this.tsParseTypeAliasDeclaration(node);
            }
            break;
          }
        }
      return super.parseStatementContent(flags, decorators);
    }
    parseAccessModifier() {
      return this.tsParseModifier(AccessModifiers);
    }
    tsHasSomeModifiers(member2, modifiers) {
      return modifiers.some((modifier) => tsIsAccessModifier(modifier) ? member2.accessibility === modifier : !!member2[modifier]);
    }
    tsIsStartOfStaticBlocks() {
      return this.isContextual(103) && this.lookaheadCharCode() === 123;
    }
    parseClassMember(classBody, member2, state) {
      this.tsParseModifiers(ClassMemberModifiers, TSErrors.InvalidModifierOnTypeParameterPositions, member2, !0);
      let callParseClassMemberWithIsStatic = () => {
        this.tsIsStartOfStaticBlocks() ? (this.next(), this.next(), this.tsHasSomeModifiers(member2, ["declare", "private", "public", "protected", "override", "abstract", "readonly", "static"]) && this.raise(TSErrors.StaticBlockCannotHaveModifier, this.state.curPosition()), super.parseClassStaticBlock(classBody, member2)) : this.parseClassMemberWithIsStatic(classBody, member2, state, !!member2.static);
      };
      member2.declare ? this.tsInAmbientContext(callParseClassMemberWithIsStatic) : callParseClassMemberWithIsStatic(), member2.decorators && member2.decorators.length > 0 && !this.hasPlugin("decorators-legacy") && (member2.type === "TSAbstractMethodDefinition" || member2.type === "TSDeclareMethod" ? this.raise(TSErrors.DecoratorAbstractMethod, member2, {
        kind: "abstract method"
      }) : (member2.type === "ClassProperty" && member2.abstract || member2.type === "ClassProperty" && member2.declare || member2.type === "TSAbstractPropertyDefinition" || member2.type === "PropertyDefinition" && member2.declare) && this.raise(TSErrors.DecoratorAbstractMethod, member2, {
        kind: member2.declare ? "declare field" : "abstract field"
      }));
    }
    parseClassMemberWithIsStatic(classBody, member2, state, isStatic) {
      let idx = this.tsTryParseIndexSignature(member2);
      if (idx) {
        classBody.body.push(idx), member2.abstract && this.raise(TSErrors.IndexSignatureHasAbstract, member2), member2.accessibility && this.raise(TSErrors.IndexSignatureHasAccessibility, member2, {
          modifier: member2.accessibility
        }), member2.declare && this.raise(TSErrors.IndexSignatureHasDeclare, member2), member2.override && this.raise(TSErrors.IndexSignatureHasOverride, member2);
        return;
      }
      !this.state.inAbstractClass && member2.abstract && this.raise(TSErrors.NonAbstractClassHasAbstractMethod, member2), member2.override && (state.hadSuperClass || this.raise(TSErrors.OverrideNotInSubClass, member2)), super.parseClassMemberWithIsStatic(classBody, member2, state, isStatic);
    }
    parsePostMemberNameModifiers(methodOrProp) {
      this.eat(13) && (methodOrProp.optional = !0), methodOrProp.readonly && this.match(6) && this.raise(TSErrors.ClassMethodHasReadonly, methodOrProp), methodOrProp.declare && this.match(6) && this.raise(TSErrors.ClassMethodHasDeclare, methodOrProp);
    }
    shouldParseExportDeclaration() {
      return this.tsIsDeclarationStart() ? !0 : super.shouldParseExportDeclaration();
    }
    parseConditional(expr, startLoc, refExpressionErrors) {
      if (!this.match(13)) return expr;
      if (refExpressionErrors != null) {
        let nextCh = this.lookaheadCharCode();
        if (nextCh === 44 || nextCh === 61 || nextCh === 58 || nextCh === 41)
          return this.setOptionalParametersError(refExpressionErrors), expr;
      }
      let startPos = this.offsetToSourcePos(startLoc.index), isRestricted = this.tsIsArrowReturnTypeRestrictedAt(startPos), allowsReturnType = isRestricted && this.state.tsArrowReturnTypeAllowed;
      this.next();
      let node = this.startNodeAt(startLoc);
      return node.test = expr, node.consequent = this.tsParseWithRestrictedArrowReturnType(() => this.parseMaybeAssignAllowIn()), this.expect(10), node.alternate = isRestricted ? this.tsParseWithRestrictedArrowReturnType(() => this.parseMaybeAssign(), allowsReturnType) : this.parseMaybeAssign(), this.finishNode(node, "ConditionalExpression");
    }
    tsIsArrowReturnTypeRestrictedAt(sourcePos) {
      return this.state.tsArrowReturnTypeRestrictionAt === sourcePos;
    }
    tsRestrictArrowReturnTypeAt(sourcePos, allowsReturnType, genericParams = !1) {
      this.state.tsArrowReturnTypeRestrictionAt = sourcePos, this.state.tsArrowReturnTypeAllowed = allowsReturnType, this.state.tsGenericArrowParams = genericParams;
    }
    tsParseWithRestrictedArrowReturnType(parse3, allowsReturnType = !1, genericParams = !1) {
      let oldAllowed = this.state.tsArrowReturnTypeAllowed, oldGeneric = this.state.tsGenericArrowParams, oldStart = this.state.tsArrowReturnTypeRestrictionAt;
      this.tsRestrictArrowReturnTypeAt(this.state.start, allowsReturnType, genericParams);
      let result = parse3();
      return this.state.tsArrowReturnTypeRestrictionAt = oldStart, this.state.tsArrowReturnTypeAllowed = oldAllowed, this.state.tsGenericArrowParams = oldGeneric, result;
    }
    parseParenItem(node, startLoc) {
      let newNode = super.parseParenItem(node, startLoc);
      if (this.eat(13) && (newNode.optional = !0, this.resetEndLocation(node)), this.match(10)) {
        let typeCastNode = this.startNodeAt(startLoc);
        return typeCastNode.expression = node, typeCastNode.typeAnnotation = this.tsParseTypeAnnotation(), this.finishNode(typeCastNode, "TSTypeCastExpression");
      }
      return node;
    }
    parseExportDeclaration(node) {
      if (!this.state.isAmbientContext && this.isContextual(124))
        return this.tsInAmbientContext(() => this.parseExportDeclaration(node));
      let startLoc = this.state.startLoc, isDeclare = this.eatContextual(124);
      if (isDeclare && (this.isContextual(124) || !this.shouldParseExportDeclaration()))
        throw this.raise(TSErrors.ExpectedAmbientAfterExportDeclare, this.state.startLoc);
      let declaration = tokenIsIdentifier(this.state.type) && this.tsTryParseExportDeclaration() || super.parseExportDeclaration(node);
      return declaration ? ((declaration.type === "TSInterfaceDeclaration" || declaration.type === "TSTypeAliasDeclaration" || isDeclare) && (node.exportKind = "type"), isDeclare && declaration.type !== "TSImportEqualsDeclaration" && (this.resetStartLocation(declaration, startLoc), declaration.declare = !0), declaration) : null;
    }
    parseClassId(node, isStatement, optionalId, bindingType) {
      if ((!isStatement || optionalId) && this.isContextual(112)) {
        node.id = null;
        return;
      }
      super.parseClassId(node, isStatement, optionalId, node.declare ? 1024 : 8331);
      let typeParameters = this.tsTryParseTypeParameters(parseInOutConstTypeParameter);
      typeParameters && (node.typeParameters = typeParameters);
    }
    parseClassPropertyAnnotation(node) {
      node.optional || (this.eat(31) ? node.definite = !0 : this.eat(13) && (node.optional = !0));
      let type = this.tsTryParseTypeAnnotation();
      type && (node.typeAnnotation = type), node.definite && (this.match(25) ? this.raise(TSErrors.DeclaratorDefiniteAssertionWithInitializer, node) : type || this.raise(TSErrors.DeclaratorDefiniteAssertionRequiresTypeAnnotation, node));
    }
    parseClassProperty(node) {
      if (this.parseClassPropertyAnnotation(node), this.state.isAmbientContext && !(node.readonly && !node.typeAnnotation) && this.match(25) && this.raise(TSErrors.DeclareClassFieldHasInitializer, this.state.startLoc), node.abstract && this.match(25)) {
        let {
          key: key2
        } = node;
        this.raise(TSErrors.AbstractPropertyHasInitializer, this.state.startLoc, {
          propertyName: key2.type === "Identifier" && !node.computed ? key2.name : `[${this.input.slice(this.offsetToSourcePos(key2.start), this.offsetToSourcePos(key2.end))}]`
        });
      }
      return super.parseClassProperty(node);
    }
    parseClassPrivateProperty(node) {
      return node.abstract && this.raise(TSErrors.PrivateElementHasAbstract, node), node.accessibility && this.raise(TSErrors.PrivateElementHasAccessibility, node, {
        modifier: node.accessibility
      }), this.parseClassPropertyAnnotation(node), super.parseClassPrivateProperty(node);
    }
    parseClassAccessorProperty(node) {
      return this.parseClassPropertyAnnotation(node), node.optional && this.raise(TSErrors.AccessorCannotBeOptional, node), super.parseClassAccessorProperty(node);
    }
    pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper) {
      let typeParameters = this.tsTryParseTypeParameters(parseConstTypeParameter);
      typeParameters && isConstructor && this.raise(TSErrors.ConstructorHasTypeParameters, typeParameters);
      let {
        declare = !1,
        kind: kind2
      } = method;
      declare && (kind2 === "get" || kind2 === "set") && this.raise(TSErrors.DeclareAccessor, method, {
        kind: kind2
      }), typeParameters && (method.typeParameters = typeParameters), super.pushClassMethod(classBody, method, isGenerator, isAsync, isConstructor, allowsDirectSuper);
    }
    pushClassPrivateMethod(classBody, method, isGenerator, isAsync) {
      let typeParameters = this.tsTryParseTypeParameters(parseConstTypeParameter);
      typeParameters && (method.typeParameters = typeParameters), super.pushClassPrivateMethod(classBody, method, isGenerator, isAsync);
    }
    declareClassPrivateMethodInScope(node, kind2) {
      node.type !== "TSDeclareMethod" && (node.type === "MethodDefinition" && node.value.body == null || super.declareClassPrivateMethodInScope(node, kind2));
    }
    parseClassSuper(node) {
      if (super.parseClassSuper(node), node.superClass)
        if (node.superClass.type === "TSInstantiationExpression") {
          let tsInstantiationExpression = node.superClass, superClass2 = tsInstantiationExpression.expression;
          this.takeSurroundingComments(superClass2, superClass2.start, superClass2.end);
          let superTypeArguments = tsInstantiationExpression.typeArguments;
          this.takeSurroundingComments(superTypeArguments, superTypeArguments.start, superTypeArguments.end), node.superClass = superClass2, node.superTypeArguments = superTypeArguments;
        } else (this.match(43) || this.match(47)) && (node.superTypeArguments = this.tsParseTypeArgumentsInExpression());
      this.eatContextual(112) && (node.implements = this.tsParseHeritageClause("implements"));
    }
    parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors) {
      let typeParameters = this.tsTryParseTypeParameters(parseConstTypeParameter);
      return typeParameters && (prop.typeParameters = typeParameters), super.parseObjPropValue(prop, startLoc, isGenerator, isAsync, isPattern, isAccessor, refExpressionErrors);
    }
    parseFunctionParams(node, isConstructor) {
      let typeParameters = this.tsTryParseTypeParameters(parseConstTypeParameter);
      typeParameters && (node.typeParameters = typeParameters), super.parseFunctionParams(node, isConstructor);
    }
    parseVarId(decl, kind2) {
      super.parseVarId(decl, kind2), decl.id.type === "Identifier" && !this.hasPrecedingLineBreak() && this.eat(31) && (decl.definite = !0);
      let type = this.tsTryParseTypeAnnotation();
      type && (decl.id.typeAnnotation = type, this.resetEndLocation(decl.id));
    }
    parseMaybeAssign(refExpressionErrors, isParenItem) {
      let startPos = this.state.start;
      if (!this.tsIsArrowReturnTypeRestrictedAt(startPos))
        return this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
      let oldStart = this.state.tsArrowReturnTypeRestrictionAt, oldAllowed = this.state.tsArrowReturnTypeAllowed, oldGeneric = this.state.tsGenericArrowParams, node = this.match(6) || this.match(43) || this.isContextual(92) ? this.tsParseMaybeArrowWithRestrictedReturnType(startPos, refExpressionErrors, isParenItem) : this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
      return this.state.tsArrowReturnTypeRestrictionAt = oldStart, this.state.tsArrowReturnTypeAllowed = oldAllowed, this.state.tsGenericArrowParams = oldGeneric, node;
    }
    tsParseWithDeferredArrowErrors(parse3) {
      if (this.optionFlags & 4096) return parse3();
      this.optionFlags |= 4096;
      try {
        return parse3();
      } finally {
        this.optionFlags &= -4097;
      }
    }
    tsShouldKeepArrowErrorAt(error, startPos) {
      if (!this.tsIsArrowReturnTypeRestrictedAt(startPos)) return !1;
      let returnTypeStart = this.tsArrowReturnTypeAt.get(startPos);
      return returnTypeStart !== void 0 && !tsIsInvalidArrowParamsError(error, returnTypeStart);
    }
    tsArrowReturnTypeAt = /* @__PURE__ */ new Map();
    tsParseMaybeArrowWithRestrictedReturnType(startPos, refExpressionErrors, isParenItem) {
      if (!this.noArrowAt.has(startPos)) {
        let allowsReturnType = this.state.tsArrowReturnTypeAllowed, parse3 = () => this.tsParseMaybeAssign(refExpressionErrors, isParenItem), state = this.state.clone(), {
          tokensLength
        } = state;
        this.tsArrowReturnTypeAt.delete(startPos);
        let result = this.tryParse(parse3, state), returnTypeStart = this.tsArrowReturnTypeAt.get(startPos);
        if (result.thrown && returnTypeStart !== void 0 && !tsIsInvalidArrowParamsError(result.error, returnTypeStart) && !(this.optionFlags & 4096)) {
          state = this.state.clone(), this.optionFlags |= 4096;
          try {
            result = this.tryParse(parse3, state);
          } finally {
            this.optionFlags &= -4097;
          }
        }
        if (result.thrown) {
          if (!this.tsArrowReturnTypeAt.has(startPos)) throw result.error;
        } else {
          result.error && (this.state = result.failState);
          let node = result.node;
          if (node.type !== "ArrowFunctionExpression" || !node.returnType || node.extra?.parenthesized)
            return node;
          let {
            start
          } = node.returnType, hasInvalidParams = result.error != null && this.state.errors.slice(state.errors.length).some((error) => tsIsInvalidArrowParamsError(error, start)), isUnambiguous = node.typeParameters ? this.hasPlugin("jsx") : tsHasUnambiguousArrowParams(node.params);
          if (!hasInvalidParams && (allowsReturnType || this.match(10)) || isUnambiguous && !(hasInvalidParams && node.async)) {
            if (result.error && !(this.optionFlags & 4096))
              throw result.error;
            return node;
          }
        }
        this.noArrowAt.add(startPos), this.state = state, this.state.tokensLength = tokensLength;
      }
      return this.tsParseMaybeAssign(refExpressionErrors, isParenItem);
    }
    tsParseMaybeAssign(refExpressionErrors, isParenItem) {
      let state, jsx2, typeCast;
      if (this.hasPlugin("jsx") && (this.match(141) || this.match(43))) {
        if (state = this.state.clone(), jsx2 = this.tryParse(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), state), !jsx2.error) return jsx2.node;
        let {
          context
        } = this.state, currentContext = context[context.length - 1];
        (currentContext === types.j_oTag || currentContext === types.j_expr) && context.pop();
      }
      if (!jsx2?.error && !this.match(43))
        return super.parseMaybeAssign(refExpressionErrors, isParenItem);
      (!state || state === this.state) && (state = this.state.clone());
      let typeParameters, arrow = this.tryParse((abort) => {
        let startPos = this.state.start;
        this.noArrowAt.has(startPos) && abort();
        let allowsReturnType = !this.match(43) || this.state.tsArrowReturnTypeAllowed, isRestricted = this.tsIsArrowReturnTypeRestrictedAt(startPos);
        typeParameters = this.tsParseTypeParameters(parseConstTypeParameter);
        let expr;
        if (isRestricted) {
          let paramsStartPos = this.state.start;
          this.tsArrowReturnTypeAt.delete(paramsStartPos);
          try {
            expr = this.tsParseWithRestrictedArrowReturnType(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), allowsReturnType, !0);
          } finally {
            let returnTypeStart = this.tsArrowReturnTypeAt.get(paramsStartPos);
            returnTypeStart !== void 0 && this.tsArrowReturnTypeAt.set(startPos, returnTypeStart);
          }
        } else
          expr = super.parseMaybeAssign(refExpressionErrors, isParenItem);
        if ((expr.type !== "ArrowFunctionExpression" || expr.extra?.parenthesized) && abort(), typeParameters?.params.length !== 0 && this.resetStartLocationFromNode(expr, typeParameters), expr.typeParameters = typeParameters, this.hasPlugin("jsx") && expr.typeParameters.params.length === 1 && !expr.typeParameters.extra?.trailingComma) {
          let parameter = expr.typeParameters.params[0];
          !parameter.constraint && !parameter.default && this.raise(TSErrors.SingleTypeParameterWithoutTrailingComma, this.optionFlags & 256 ? createPositionWithColumnOffset(parameter.loc.end, 1) : parameter, {
            typeParameterName: parameter.name.name
          });
        }
        return expr;
      }, state);
      if (jsx2 && arrow.node && arrow.error && !(this.optionFlags & 4096))
        throw arrow.error;
      if (arrow.error && this.tsShouldKeepArrowErrorAt(arrow.error, state.start)) {
        if (!arrow.node) throw arrow.error;
        return this.state = arrow.failState, typeParameters && this.reportReservedArrowTypeParam(typeParameters), arrow.node;
      }
      if (!arrow.error && !arrow.aborted)
        return typeParameters && this.reportReservedArrowTypeParam(typeParameters), arrow.node;
      if (!jsx2 && (assert(!this.hasPlugin("jsx")), typeCast = this.tryParse(() => super.parseMaybeAssign(refExpressionErrors, isParenItem), state), !typeCast.error))
        return typeCast.node;
      if (jsx2?.node)
        return this.state = jsx2.failState, jsx2.node;
      if (arrow.node)
        return this.state = arrow.failState, typeParameters && this.reportReservedArrowTypeParam(typeParameters), arrow.node;
      if (typeCast?.node)
        return this.state = typeCast.failState, typeCast.node;
      throw jsx2?.error || arrow.error || typeCast?.error;
    }
    reportReservedArrowTypeParam(node) {
      node.params.length === 1 && !node.params[0].constraint && !node.extra?.trailingComma && this.getPluginOption("typescript", "disallowAmbiguousJSXLike") && this.raise(TSErrors.ReservedArrowTypeParam, node);
    }
    parseMaybeUnary(refExpressionErrors, sawUnary) {
      return !this.hasPlugin("jsx") && this.match(43) ? this.tsParseTypeAssertion() : super.parseMaybeUnary(refExpressionErrors, sawUnary);
    }
    parseArrow(node) {
      if (this.match(10)) {
        let startPos = this.offsetToSourcePos(node.start);
        if (this.noArrowAt.has(startPos)) return;
        let returnTypeStart = this.sourceToOffsetPos(this.state.start), result = this.tryParse((abort) => {
          let returnType = this.tsParseTypeOrTypePredicateAnnotation(10);
          return (this.canInsertSemicolon() || !this.match(15)) && abort(), returnType;
        });
        if (result.aborted) return;
        result.thrown || (result.error && (this.state = result.failState), node.returnType = result.node, this.tsIsArrowReturnTypeRestrictedAt(startPos) && this.tsArrowReturnTypeAt.set(startPos, returnTypeStart));
      }
      return super.parseArrow(node);
    }
    parseFunctionParamType(param) {
      this.eat(13) && (param.optional = !0);
      let type = this.tsTryParseTypeAnnotation();
      return type && (param.typeAnnotation = type), this.resetEndLocation(param), param;
    }
    isAssignable(node, isBinding) {
      switch (node.type) {
        case "TSTypeCastExpression":
          return this.isAssignable(node.expression, isBinding);
        case "TSParameterProperty":
          return !0;
        default:
          return super.isAssignable(node, isBinding);
      }
    }
    toAssignable(node, isLHS = !1) {
      if (tsIsTypeCast(node)) {
        isLHS ? this.expressionScope.recordArrowParameterBindingError(TSErrors.UnexpectedTypeCastInParameter, node) : this.raiseOnce(TSErrors.UnexpectedTypeCastInParameter, node), this.toAssignable(node.expression, isLHS);
        return;
      }
      switch (node.type) {
        case "ParenthesizedExpression":
          this.toAssignableParenthesizedExpression(node, isLHS);
          break;
        case "AssignmentExpression":
          !isLHS && node.left.type === "TSTypeCastExpression" && (node.left = this.typeCastToParameter(node.left));
        default:
          super.toAssignable(node, isLHS);
      }
    }
    toAssignableParenthesizedExpression(node, isLHS) {
      tsIsTypeCast(node.expression) || node.expression.type === "ParenthesizedExpression" ? this.toAssignable(node.expression, isLHS) : super.toAssignable(node, isLHS);
    }
    checkToRestConversion(node, allowPattern) {
      tsIsTypeCast(node) ? this.checkToRestConversion(node.expression, !1) : super.checkToRestConversion(node, allowPattern);
    }
    isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding) {
      switch (type) {
        case "TSTypeCastExpression":
          return !0;
        case "TSParameterProperty":
          return "parameter";
        case "TSNonNullExpression":
          return "expression";
        case "TSAsExpression":
        case "TSSatisfiesExpression":
        case "TSTypeAssertion":
          return (binding !== 64 || !isUnparenthesizedInAssign) && ["expression", !0];
        default:
          return super.isValidLVal(type, disallowCallExpression, isUnparenthesizedInAssign, binding);
      }
    }
    parseBindingAtom() {
      return this.state.type === 74 ? this.parseIdentifier(!0) : super.parseBindingAtom();
    }
    parseMaybeDecoratorArguments(expr, startLoc) {
      if (this.match(43) || this.match(47)) {
        let typeArguments = this.tsParseTypeArgumentsInExpression();
        if (this.match(6)) {
          let call2 = super.parseMaybeDecoratorArguments(expr, startLoc);
          return call2.typeArguments = typeArguments, call2;
        }
        this.unexpected(null, 6);
      }
      return super.parseMaybeDecoratorArguments(expr, startLoc);
    }
    checkCommaAfterRest(close) {
      return this.state.isAmbientContext && this.match(8) && this.lookaheadCharCode() === close ? (this.next(), !1) : super.checkCommaAfterRest(close);
    }
    isClassMethod() {
      return this.match(43) || super.isClassMethod();
    }
    isClassProperty() {
      return this.match(31) || this.match(10) || super.isClassProperty();
    }
    parseMaybeDefault(startLoc, left) {
      let node = super.parseMaybeDefault(startLoc, left);
      return node.type === "AssignmentPattern" && node.typeAnnotation && node.right.start < node.typeAnnotation.start && this.raise(TSErrors.TypeAnnotationAfterAssign, node.typeAnnotation), node;
    }
    getTokenFromCode(code2) {
      if (this.state.inType) {
        if (code2 === 62) {
          this.finishOp(44, 1);
          return;
        }
        if (code2 === 60) {
          this.finishOp(43, 1);
          return;
        }
      }
      super.getTokenFromCode(code2);
    }
    reScan_lt_gt() {
      let {
        type
      } = this.state;
      type === 43 ? (this.state.pos -= 1, this.readToken_lt()) : type === 44 && (this.state.pos -= 1, this.readToken_gt());
    }
    reScan_lt() {
      let {
        type
      } = this.state;
      return type === 47 ? (this.state.pos -= 2, this.finishOp(43, 1), 43) : type;
    }
    toAssignableListItem(exprList, index, isLHS) {
      let node = exprList[index];
      node.type === "TSTypeCastExpression" && (exprList[index] = this.typeCastToParameter(node)), super.toAssignableListItem(exprList, index, isLHS);
    }
    typeCastToParameter(node) {
      return node.expression.typeAnnotation = node.typeAnnotation, this.resetEndLocationFromNode(node.expression, node.typeAnnotation), node.expression;
    }
    shouldParseArrow(params) {
      return this.match(10) ? params.every((expr) => this.isAssignable(expr, !0)) : super.shouldParseArrow(params);
    }
    parseAsyncArrowHead(startLoc) {
      if (!this.match(10)) return super.parseAsyncArrowHead(startLoc);
      let returnTypeStart = this.sourceToOffsetPos(this.state.start), result = this.tryParse((abort) => {
        let returnType = this.tsParseTypeAnnotation();
        return this.match(15) || abort(), returnType;
      });
      if (result.aborted || result.thrown) return;
      result.error && (this.state = result.failState);
      let startPos = this.offsetToSourcePos(startLoc.index);
      this.tsIsArrowReturnTypeRestrictedAt(startPos) && this.tsArrowReturnTypeAt.set(startPos, returnTypeStart);
      let node = this.startNodeAt(startLoc);
      return node.returnType = result.node, node;
    }
    atPossibleAsyncArrow(base) {
      return super.atPossibleAsyncArrow(base) && !this.noArrowAt.has(this.offsetToSourcePos(base.start));
    }
    parseMaybeConditional(refExpressionErrors) {
      if (!this.tsIsArrowReturnTypeRestrictedAt(this.state.start))
        return super.parseMaybeConditional(refExpressionErrors);
      let allowsReturnType = this.state.tsArrowReturnTypeAllowed, expr = super.parseMaybeConditional(refExpressionErrors);
      return tokenIsAssignment(this.state.type) && this.tsRestrictArrowReturnTypeAt(this.nextTokenStart(), allowsReturnType), expr;
    }
    parseArrowExpression(node, params, isAsync, trailingCommaLoc) {
      let startPos = this.offsetToSourcePos(node.start);
      if (this.tsIsArrowReturnTypeRestrictedAt(startPos)) {
        let genericParams = this.state.tsGenericArrowParams, parse3 = () => super.parseArrowExpression(node, params, isAsync, trailingCommaLoc);
        return this.tsParseWithRestrictedArrowReturnType(genericParams && node.returnType ? () => this.tsParseWithDeferredArrowErrors(parse3) : parse3, this.state.tsArrowReturnTypeAllowed || !genericParams && tsHasUnambiguousArrowParams(params));
      }
      return super.parseArrowExpression(node, params, isAsync, trailingCommaLoc);
    }
    canHaveLeadingDecorator() {
      return super.canHaveLeadingDecorator() || this.isAbstractClass();
    }
    jsxParseOpeningElementAfterName(node) {
      if (this.match(43) || this.match(47)) {
        let typeArguments = this.tsTryParseAndCatch(() => this.tsParseTypeArgumentsInExpression());
        typeArguments && (node.typeArguments = typeArguments);
      }
      return super.jsxParseOpeningElementAfterName(node);
    }
    getGetterSetterExpectedParamCount(method) {
      let baseCount = super.getGetterSetterExpectedParamCount(method), firstParam = this.getObjectOrClassMethodParams(method)[0];
      return firstParam && this.isThisParam(firstParam) ? baseCount + 1 : baseCount;
    }
    parseCatchClauseParam() {
      let param = super.parseCatchClauseParam(), type = this.tsTryParseTypeAnnotation();
      return type && (param.typeAnnotation = type, this.resetEndLocation(param)), param;
    }
    tsInAmbientContext(cb) {
      let {
        isAmbientContext: oldIsAmbientContext,
        strict: oldStrict
      } = this.state;
      this.state.isAmbientContext = !0, this.state.strict = !1;
      try {
        return cb();
      } finally {
        this.state.isAmbientContext = oldIsAmbientContext, this.state.strict = oldStrict;
      }
    }
    parseClass(node, isStatement, optionalId) {
      let oldInAbstractClass = this.state.inAbstractClass;
      this.state.inAbstractClass = !!node.abstract;
      try {
        return super.parseClass(node, isStatement, optionalId);
      } finally {
        this.state.inAbstractClass = oldInAbstractClass;
      }
    }
    tsParseAbstractDeclaration(node, decorators) {
      if (this.match(76))
        return node.abstract = !0, this.maybeTakeDecorators(decorators, this.parseClass(node, !0, !1));
      if (this.isContextual(128))
        return this.hasFollowingLineBreak() ? null : (node.abstract = !0, this.raise(TSErrors.NonClassMethodPropertyHasAbstractModifier, node), this.tsParseInterfaceDeclaration(node));
      throw this.unexpected(null, 76);
    }
    parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope) {
      let method = super.parseMethod(node, isGenerator, isAsync, isConstructor, allowDirectSuper, type, inClassScope);
      if ((method.abstract || method.type === "TSAbstractMethodDefinition") && (this.hasPlugin("estree") ? method.value : method).body) {
        let {
          key: key2
        } = method;
        this.raise(TSErrors.AbstractMethodHasImplementation, method, {
          methodName: key2.type === "Identifier" && !method.computed ? key2.name : `[${this.input.slice(this.offsetToSourcePos(key2.start), this.offsetToSourcePos(key2.end))}]`
        });
      }
      return method;
    }
    tsParseTypeParameterName() {
      return this.parseIdentifier();
    }
    shouldParseAsAmbientContext() {
      return !!this.getPluginOption("typescript", "dts");
    }
    parse() {
      return this.shouldParseAsAmbientContext() && (this.state.isAmbientContext = !0), super.parse();
    }
    getExpression() {
      return this.shouldParseAsAmbientContext() && (this.state.isAmbientContext = !0), super.getExpression();
    }
    parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly) {
      return !isString && isMaybeTypeOnly ? (this.parseTypeOnlyExportSpecifier(node, isInTypeExport), this.finishNode(node, "ExportSpecifier")) : (node.exportKind = "value", super.parseExportSpecifier(node, isString, isInTypeExport, isMaybeTypeOnly));
    }
    parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly) {
      return !importedIsString && isMaybeTypeOnly ? (this.parseTypeOnlyImportSpecifier(specifier), this.finishNode(specifier, "ImportSpecifier")) : (specifier.importKind = "value", super.parseImportSpecifier(specifier, importedIsString, isInTypeOnlyImport, isMaybeTypeOnly));
    }
    checkImportSpecifier(specifier, isInTypeOnlyImport) {
      let hasTypeSpecifier = specifier.importKind === "type";
      hasTypeSpecifier && isInTypeOnlyImport && this.raise(TSErrors.TypeModifierIsUsedInTypeImports, specifier), super.checkImportSpecifier(specifier, isInTypeOnlyImport, hasTypeSpecifier || isInTypeOnlyImport ? 4098 : 4096);
    }
    parseTypeOnlyImportSpecifier(node) {
      let leftOfAs = node.imported, hasTypeSpecifier = !1;
      if (this.isContextual(90)) {
        let firstAs = this.parseIdentifier();
        if (this.isContextual(90)) {
          let secondAs = this.parseIdentifier();
          tokenIsKeywordOrIdentifier(this.state.type) ? (hasTypeSpecifier = !0, leftOfAs = firstAs, node.local = this.parseIdentifier()) : node.local = secondAs;
        } else tokenIsKeywordOrIdentifier(this.state.type) ? node.local = this.parseIdentifier() : (hasTypeSpecifier = !0, leftOfAs = firstAs);
      } else this.tsIsStartOfModuleExportName() && (hasTypeSpecifier = !0, leftOfAs = this.parseModuleExportName());
      node.imported = leftOfAs, node.importKind = hasTypeSpecifier ? "type" : "value", node.local ??= this.eatContextual(90) ? this.parseIdentifier() : this.cloneIdentifier(node.imported);
    }
    parseTypeOnlyExportSpecifier(node, isInTypeOnly) {
      let local = node.local, hasTypeSpecifier = !1;
      if (this.isContextual(90)) {
        let firstAs = this.parseIdentifier();
        if (this.isContextual(90)) {
          let secondAs = this.parseIdentifier();
          this.tsIsStartOfModuleExportName() ? (hasTypeSpecifier = !0, node.local = firstAs, node.exported = this.parseModuleExportName()) : node.exported = secondAs;
        } else this.tsIsStartOfModuleExportName() ? node.exported = this.parseModuleExportName() : (hasTypeSpecifier = !0, node.local = firstAs);
      } else this.tsIsStartOfModuleExportName() && (hasTypeSpecifier = !0, node.local = this.parseModuleExportName());
      hasTypeSpecifier && isInTypeOnly && this.raise(TSErrors.TypeModifierIsUsedInTypeExports, local), node.exportKind = hasTypeSpecifier ? "type" : "value", node.exported ??= this.eatContextual(90) ? this.parseModuleExportName() : this.isStringModuleExportName(node.local) ? this.cloneStringLiteral(node.local) : this.cloneIdentifier(node.local);
    }
    tsIsStartOfModuleExportName() {
      return tokenIsKeywordOrIdentifier(this.state.type) || this.match(133);
    }
    fillOptionalPropertiesForTSESLint(node) {
      switch (node.type) {
        case "ImportDeclaration":
          node.phase ??= null;
          return;
        case "ExpressionStatement":
          node.directive ??= void 0;
          return;
        case "RestElement":
          node.value = void 0;
        case "Identifier":
        case "ArrayPattern":
        case "AssignmentPattern":
        case "ObjectPattern":
          node.decorators ??= [], node.optional ??= !1, node.typeAnnotation ??= void 0;
          return;
        case "TSParameterProperty":
          node.accessibility ??= void 0, node.decorators ??= [], node.override ??= !1, node.readonly ??= !1, node.static ??= !1;
          return;
        case "TSEmptyBodyFunctionExpression":
          node.body = null;
        case "TSDeclareFunction":
        case "FunctionDeclaration":
        case "FunctionExpression":
        case "ClassMethod":
        case "ClassPrivateMethod":
          node.declare ??= !1, node.returnType ??= void 0, node.typeParameters ??= void 0;
          return;
        case "Property":
          node.optional ??= !1;
          return;
        case "TSMethodSignature":
        case "TSPropertySignature":
          node.optional ??= !1;
        case "TSIndexSignature":
          node.accessibility ??= void 0, node.readonly ??= !1, node.static ??= !1;
          return;
        case "TSAbstractPropertyDefinition":
        case "PropertyDefinition":
        case "TSAbstractAccessorProperty":
        case "AccessorProperty":
          node.declare ??= !1, node.definite ??= !1, node.readonly ??= !1, node.typeAnnotation ??= void 0;
        case "TSAbstractMethodDefinition":
        case "MethodDefinition":
          node.accessibility ??= void 0, node.decorators ??= [], node.override ??= !1, node.optional ??= !1;
          return;
        case "ClassExpression":
          node.id ??= null;
        case "ClassDeclaration":
          node.abstract ??= !1, node.declare ??= !1, node.decorators ??= [], node.implements ??= [], node.superTypeArguments ??= void 0, node.typeParameters ??= void 0;
          return;
        case "TSTypeAliasDeclaration":
        case "VariableDeclaration":
          node.declare ??= !1;
          return;
        case "VariableDeclarator":
          node.definite ??= !1;
          return;
        case "TSEnumDeclaration":
          node.const ??= !1, node.declare ??= !1;
          return;
        case "TSEnumMember":
          node.computed ??= !1;
          return;
        case "TSImportType":
          node.qualifier ??= null, node.options ??= null, node.typeArguments ??= null;
          return;
        case "TSInterfaceDeclaration":
          node.declare ??= !1, node.extends ??= [];
          return;
        case "TSMappedType":
          node.optional ??= !1, node.readonly ??= void 0;
          return;
        case "TSModuleDeclaration":
          node.declare ??= !1, node.global ??= node.kind === "global";
          return;
        case "TSTypeParameter":
          node.const ??= !1, node.in ??= !1, node.out ??= !1;
          return;
      }
    }
    chStartsBindingIdentifierAndNotRelationalOperator(ch, pos) {
      if (isIdentifierStart(ch)) {
        if (keywordAndTSRelationalOperator.lastIndex = pos, keywordAndTSRelationalOperator.test(this.input)) {
          let endCh = this.codePointAtPos(keywordAndTSRelationalOperator.lastIndex);
          if (!isIdentifierChar(endCh) && endCh !== 92)
            return !1;
        }
        return !0;
      } else return ch === 92;
    }
    nextTokenIsIdentifierAndNotTSRelationalOperatorOnSameLine() {
      let next = this.nextTokenInLineStart(), nextCh = this.codePointAtPos(next);
      return this.chStartsBindingIdentifierAndNotRelationalOperator(nextCh, next);
    }
    nextTokenIsStringLiteralOnSameLine() {
      let next = this.nextTokenInLineStart(), nextCh = this.codePointAtPos(next);
      return nextCh === 34 || nextCh === 39;
    }
  };
}
function isPossiblyLiteralEnum(expression) {
  if (expression.type !== "MemberExpression") return !1;
  let {
    computed,
    property
  } = expression;
  return computed && property.type !== "StringLiteral" && (property.type !== "TemplateLiteral" || property.expressions.length > 0) ? !1 : isUncomputedMemberExpressionChain(expression.object);
}
function isValidAmbientConstInitializer(expression, estree2) {
  let {
    type
  } = expression;
  if (expression.extra?.parenthesized)
    return !1;
  if (estree2) {
    if (type === "Literal") {
      let {
        value
      } = expression;
      if (typeof value == "string" || typeof value == "boolean")
        return !0;
    }
  } else if (type === "StringLiteral" || type === "BooleanLiteral")
    return !0;
  return !!(isNumber(expression, estree2) || isNegativeNumber(expression, estree2) || type === "TemplateLiteral" && expression.expressions.length === 0 || isPossiblyLiteralEnum(expression));
}
function isNumber(expression, estree2) {
  return estree2 ? expression.type === "Literal" && (typeof expression.value == "number" || "bigint" in expression) : expression.type === "NumericLiteral" || expression.type === "BigIntLiteral";
}
function isNegativeNumber(expression, estree2) {
  if (expression.type === "UnaryExpression") {
    let {
      operator,
      argument
    } = expression;
    if (operator === "-" && isNumber(argument, estree2))
      return !0;
  }
  return !1;
}
function isUncomputedMemberExpressionChain(expression) {
  return expression.type === "Identifier" ? !0 : expression.type !== "MemberExpression" || expression.computed ? !1 : isUncomputedMemberExpressionChain(expression.object);
}
function buildModifiersMap(allowed, disallow = []) {
  let map = /* @__PURE__ */ new Map();
  for (let modifier of allowed)
    map.set(modifier, !0);
  for (let modifier of disallow)
    map.set(modifier, !1);
  return map;
}
var PlaceholderErrorTemplates = {
  ClassNameIsRequired: "A class name is required.",
  UnexpectedSpace: "Unexpected space in placeholder."
}, PlaceholderErrors = ParseErrorEnum`placeholders`(PlaceholderErrorTemplates), placeholders = (superClass) => class extends superClass {
  parsePlaceholder(expectedNode) {
    if (this.match(132)) {
      let node = this.startNode();
      return this.next(), this.assertNoSpace(), node.name = super.parseIdentifier(!0), this.assertNoSpace(), this.expect(132), this.finishPlaceholder(node, expectedNode);
    }
  }
  finishPlaceholder(node, expectedNode) {
    let placeholder = node;
    return (!placeholder.expectedNode || !placeholder.type) && (placeholder = this.finishNode(placeholder, "Placeholder")), placeholder.expectedNode = expectedNode, placeholder;
  }
  getTokenFromCode(code2) {
    code2 === 37 && this.input.charCodeAt(this.state.pos + 1) === 37 ? this.finishOp(132, 2) : super.getTokenFromCode(code2);
  }
  parseExprAtom(refExpressionErrors) {
    return this.parsePlaceholder("Expression") || super.parseExprAtom(refExpressionErrors);
  }
  parseIdentifier(liberal) {
    return this.parsePlaceholder("Identifier") || super.parseIdentifier(liberal);
  }
  checkReservedWord(word, startLoc, checkKeywords, isBinding) {
    word !== void 0 && super.checkReservedWord(word, startLoc, checkKeywords, isBinding);
  }
  cloneIdentifier(node) {
    let cloned = super.cloneIdentifier(node);
    return cloned.type === "Placeholder" && (cloned.expectedNode = node.expectedNode), cloned;
  }
  cloneStringLiteral(node) {
    return node.type === "Placeholder" ? this.cloneIdentifier(node) : super.cloneStringLiteral(node);
  }
  parseBindingAtom() {
    return this.parsePlaceholder("Pattern") || super.parseBindingAtom();
  }
  isValidLVal(type, disallowCallExpression, isParenthesized, binding) {
    return type === "Placeholder" || super.isValidLVal(type, disallowCallExpression, isParenthesized, binding);
  }
  toAssignable(node, isLHS) {
    node && node.type === "Placeholder" && node.expectedNode === "Expression" ? node.expectedNode = "Pattern" : super.toAssignable(node, isLHS);
  }
  chStartsBindingIdentifier(ch, pos) {
    if (super.chStartsBindingIdentifier(ch, pos))
      return !0;
    let next = this.nextTokenStart();
    return this.input.charCodeAt(next) === 37 && this.input.charCodeAt(next + 1) === 37;
  }
  verifyBreakContinue(node, isBreak) {
    node.label?.type !== "Placeholder" && super.verifyBreakContinue(node, isBreak);
  }
  parseExpressionStatement(node, expr, flags) {
    if (expr.type !== "Placeholder" || expr.extra?.parenthesized)
      return super.parseExpressionStatement(node, expr, flags);
    if (this.match(10)) {
      let stmt = node;
      return stmt.label = this.finishPlaceholder(expr, "Identifier"), this.next(), stmt.body = flags & 8 ? super.parseStatementOrSloppyAnnexBFunctionDeclaration(!0) : super.parseStatement(), this.finishNode(stmt, "LabeledStatement");
    }
    this.semicolon();
    let stmtPlaceholder = node;
    return stmtPlaceholder.name = expr.name, this.finishPlaceholder(stmtPlaceholder, "Statement");
  }
  parseBlock(createNewLexicalScope) {
    return this.parsePlaceholder("BlockStatement") || super.parseBlock(createNewLexicalScope);
  }
  parseFunctionId(requireId) {
    return this.parsePlaceholder("Identifier") || super.parseFunctionId(requireId);
  }
  parseClass(node, isStatement, optionalId) {
    let type = isStatement ? "ClassDeclaration" : "ClassExpression";
    this.next();
    let oldStrict = this.state.strict, placeholder = this.parsePlaceholder("Identifier");
    if (this.state.strict = !0, placeholder)
      if (this.match(77) || this.match(132) || this.match(2))
        node.id = placeholder;
      else {
        if (optionalId || !isStatement)
          return node.id = null, node.body = this.finishPlaceholder(placeholder, "ClassBody"), this.state.strict = oldStrict, this.finishNode(node, type);
        throw this.raise(PlaceholderErrors.ClassNameIsRequired, this.state.startLoc);
      }
    else
      this.parseClassId(node, isStatement, optionalId);
    return super.parseClassSuper(node), this.match(132) ? (this.state.strict = oldStrict, node.body = this.parsePlaceholder("ClassBody")) : node.body = super.parseClassBody(!!node.superClass, oldStrict), this.finishNode(node, type);
  }
  parseExport(node, decorators) {
    let placeholder = this.parsePlaceholder("Identifier");
    if (!placeholder) return super.parseExport(node, decorators);
    let node2 = node;
    if (!this.isContextual(95) && !this.match(8))
      return node2.specifiers = [], node2.source = null, node2.declaration = this.finishPlaceholder(placeholder, "Declaration"), this.finishNode(node2, "ExportNamedDeclaration");
    this.expectPlugin("exportDefaultFrom");
    let specifier = this.startNode();
    return specifier.exported = placeholder, node2.specifiers = [this.finishNode(specifier, "ExportDefaultSpecifier")], super.parseExport(node2, decorators);
  }
  isExportDefaultSpecifier() {
    if (this.match(61)) {
      let next = this.nextTokenStart();
      if (this.isUnparsedContextual(next, "from") && this.input.startsWith(tokenLabelName(132), this.hasPlugin("exportDefaultFrom") ? this.nextTokenStartSince(next + 4) : this.nextTokenInLineStartSince(next + 4)))
        return !0;
    }
    return super.isExportDefaultSpecifier();
  }
  maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier) {
    return node.specifiers?.length ? !0 : super.maybeParseExportDefaultSpecifier(node, maybeDefaultIdentifier);
  }
  checkNamedExport() {
  }
  parseImport(node) {
    let placeholder = this.parsePlaceholder("Identifier");
    if (!placeholder) return super.parseImport(node);
    if (node.specifiers = [], !this.isContextual(95) && !this.match(8))
      return node.source = this.finishPlaceholder(placeholder, "StringLiteral"), this.maybeParseImportAttributes(node), this.semicolon(), this.sawUnambiguousESM = !0, this.finishNode(node, "ImportDeclaration");
    let specifier = this.startNodeAtNode(placeholder);
    return specifier.local = placeholder, node.specifiers.push(this.finishNode(specifier, "ImportDefaultSpecifier")), this.eat(8) && (this.maybeParseStarImportSpecifier(node) || this.parseNamedOrFilteredImportSpecifiers(node)), this.expectContextual(95), super.parseImportSourceAndAttributes(node);
  }
  parseImportSource() {
    return this.parsePlaceholder("StringLiteral") || super.parseImportSource();
  }
  assertNoSpace() {
    this.state.start > this.offsetToSourcePos(this.state.lastTokEndLoc.index) && this.raise(PlaceholderErrors.UnexpectedSpace, this.state.lastTokEndLoc);
  }
}, v8intrinsic = (superClass) => class extends superClass {
  parseV8Intrinsic() {
    if (this.match(50)) {
      let v8IntrinsicStartLoc = this.state.startLoc, node = this.startNode();
      if (this.next(), tokenIsIdentifier(this.state.type)) {
        this.setLoc(this.state.startLoc);
        let name2 = this.parseIdentifierName(), identifier = this.createIdentifier(node, name2);
        if (this.castNodeTo(identifier, "V8IntrinsicIdentifier"), this.match(6))
          return identifier;
      }
      this.unexpected(v8IntrinsicStartLoc);
    }
  }
  parseExprAtom(refExpressionErrors) {
    return this.parseV8Intrinsic() || super.parseExprAtom(refExpressionErrors);
  }
}, PIPELINE_PROPOSALS = ["fsharp", "hack"], TOPIC_TOKENS = ["^^", "@@", "^", "%", "#"];
function validatePlugins(pluginsMap) {
  if (pluginsMap.has("decorators") && pluginsMap.has("decorators-legacy"))
    throw new Error("Cannot use the decorators and decorators-legacy plugin together");
  if (pluginsMap.has("flow") && pluginsMap.has("typescript"))
    throw new Error("Cannot combine flow and typescript plugins.");
  if (pluginsMap.has("placeholders") && pluginsMap.has("v8intrinsic"))
    throw new Error("Cannot combine placeholders and v8intrinsic plugins.");
  if (pluginsMap.has("pipelineOperator")) {
    let proposal = pluginsMap.get("pipelineOperator").proposal;
    if (!PIPELINE_PROPOSALS.includes(proposal)) {
      let proposalList = PIPELINE_PROPOSALS.map((p) => `"${p}"`).join(", ");
      throw new Error(`"pipelineOperator" requires "proposal" option whose value must be one of: ${proposalList}.`);
    }
    if (proposal === "hack") {
      if (pluginsMap.has("placeholders"))
        throw new Error("Cannot combine placeholders plugin and Hack-style pipes.");
      if (pluginsMap.has("v8intrinsic"))
        throw new Error("Cannot combine v8intrinsic plugin and Hack-style pipes.");
      let topicToken = pluginsMap.get("pipelineOperator").topicToken;
      if (!TOPIC_TOKENS.includes(topicToken)) {
        let tokenList = TOPIC_TOKENS.map((t) => `"${t}"`).join(", ");
        throw new Error(`"pipelineOperator" in "proposal": "hack" mode also requires a "topicToken" option whose value must be one of: ${tokenList}.`);
      }
    }
  }
  if (pluginsMap.has("moduleAttributes"))
    throw new Error("`moduleAttributes` has been removed in Babel 8, please migrate to import attributes instead.");
  if (pluginsMap.has("importAssertions"))
    throw new Error("`importAssertions` has been removed in Babel 8, please use import attributes instead.");
  if (pluginsMap.has("deprecatedImportAssert") ? console.warn("`deprecatedImportAssert` has been removed in Babel 8, please use import attributes instead.") : pluginsMap.has("importAttributes") && pluginsMap.get("importAttributes").deprecatedAssertSyntax && console.warn("The 'importAttributes' plugin has been removed in Babel 8. Please migrate any usage of `assert`-style attributes to `with`."), pluginsMap.has("recordAndTuple"))
    throw new Error("The 'recordAndTuple' plugin has been removed in Babel 8. Please remove it from your configuration.");
  if (pluginsMap.has("asyncDoExpressions") && !pluginsMap.has("doExpressions")) {
    let error = new Error("'asyncDoExpressions' requires 'doExpressions', please add 'doExpressions' to parser plugins.");
    throw error.missingPlugins = "doExpressions", error;
  }
  if (pluginsMap.has("optionalChainingAssign") && pluginsMap.get("optionalChainingAssign").version !== "2023-07")
    throw new Error("The 'optionalChainingAssign' plugin requires a 'version' option, representing the last proposal update. Currently, the only supported value is '2023-07'.");
  if (pluginsMap.has("discardBinding") && pluginsMap.get("discardBinding").syntaxType !== "void")
    throw new Error("The 'discardBinding' plugin requires a 'syntaxType' option. Currently the only supported value is 'void'.");
  if (pluginsMap.has("decimal"))
    throw new Error("The 'decimal' plugin has been removed in Babel 8. Please remove it from your configuration.");
  if (pluginsMap.has("importReflection"))
    throw new Error("The 'importReflection' plugin has been removed in Babel 8. Use 'sourcePhaseImports' instead, and replace 'import module' with 'import source' in your code.");
  if (pluginsMap.has("deferredReexports") && !pluginsMap.has("deferredImportEvaluation"))
    throw new Error("The 'deferredReexports' plugin requires 'deferredImportEvaluation'.");
}
var mixinPlugins = {
  estree,
  jsx,
  flow,
  typescript,
  v8intrinsic,
  placeholders
}, mixinPluginNames = Object.keys(mixinPlugins), Parser = class extends StatementParser {
  constructor(options, input, pluginsMap) {
    let normalizedOptions = getOptions(options);
    super(normalizedOptions, input), this.options = normalizedOptions, this.initializeScopes(), this.plugins = pluginsMap, this.filename = normalizedOptions.sourceFilename, this.startIndex = normalizedOptions.startIndex;
    let optionFlags = 0;
    normalizedOptions.allowAwaitOutsideFunction && (optionFlags |= 1), normalizedOptions.allowReturnOutsideFunction && (optionFlags |= 2), normalizedOptions.allowImportExportEverywhere && (optionFlags |= 8), normalizedOptions.allowSuperOutsideMethod && (optionFlags |= 16), normalizedOptions.allowUndeclaredExports && (optionFlags |= 64), normalizedOptions.allowNewTargetOutsideFunction && (optionFlags |= 4), normalizedOptions.allowYieldOutsideFunction && (optionFlags |= 32), normalizedOptions.ranges && (optionFlags |= 128), normalizedOptions.locations === !0 && (optionFlags |= 256), normalizedOptions.tokens && (optionFlags |= 512), normalizedOptions.createImportExpressions && (optionFlags |= 1024), normalizedOptions.createParenthesizedExpressions && (optionFlags |= 2048), normalizedOptions.errorRecovery && (optionFlags |= 4096), normalizedOptions.attachComment && (optionFlags |= 8192), normalizedOptions.annexB && (optionFlags |= 16384), this.optionFlags = optionFlags;
  }
  getScopeHandler() {
    return ScopeHandler;
  }
  parse() {
    this.enterInitialScopes();
    let file = this.startNode(), program = this.startNode();
    this.nextToken(), file.errors = [];
    let result = this.parseTopLevel(file, program);
    return result.errors = this.state.errors, result.comments.length = this.state.commentsLen, result;
  }
};
function parse(input, options) {
  if (options?.sourceType === "unambiguous") {
    options = {
      ...options
    };
    try {
      options.sourceType = "module";
      let parser = getParser(options, input), ast2 = parser.parse();
      if (parser.sawUnambiguousESM)
        return ast2;
      if (parser.ambiguousScriptDifferentAst)
        try {
          return options.sourceType = "script", getParser(options, input).parse();
        } catch {
        }
      else
        ast2.program.sourceType = "script";
      return ast2;
    } catch (moduleError) {
      try {
        return options.sourceType = "script", getParser(options, input).parse();
      } catch {
      }
      throw moduleError;
    }
  } else
    return getParser(options, input).parse();
}
function parseExpression(input, options) {
  let parser = getParser(options, input);
  return parser.options.strictMode && (parser.state.strict = !0), parser.getExpression();
}
function generateExportedTokenTypes(internalTokenTypes) {
  let tokenTypes2 = {};
  for (let typeName of Object.keys(internalTokenTypes))
    tokenTypes2[typeName] = getExportedToken(internalTokenTypes[typeName]);
  return tokenTypes2;
}
var tokTypes = generateExportedTokenTypes(tt);
function getParser(options, input) {
  let cls = Parser, pluginsMap = /* @__PURE__ */ new Map();
  if (options?.plugins) {
    for (let plugin of options.plugins) {
      let name2, opts;
      typeof plugin == "string" ? name2 = plugin : [name2, opts] = plugin, pluginsMap.has(name2) || pluginsMap.set(name2, opts || {});
    }
    validatePlugins(pluginsMap), cls = getParserClass(pluginsMap);
  }
  return new cls(options, input, pluginsMap);
}
var parserClassCache = /* @__PURE__ */ new Map();
function getParserClass(pluginsMap) {
  let pluginList = [];
  for (let name2 of mixinPluginNames)
    pluginsMap.has(name2) && pluginList.push(name2);
  let key2 = pluginList.join("|"), cls = parserClassCache.get(key2);
  if (!cls) {
    cls = Parser;
    for (let plugin of pluginList)
      cls = mixinPlugins[plugin](cls);
    parserClassCache.set(key2, cls);
  }
  return cls;
}

// src/who.mjs
async function who(ctx, text, when) {
  let e;
  try {
    e = parseExpression(text);
  } catch (x) {
    throw new Error(`Cannot read ${text}: ${x.message}`);
  }
  if (!e.type.endsWith("MemberExpression")) throw new Error('Give a value that belongs to an object, like game.player.hp or object("Car").position.y');
  let src = (n) => text.slice(n.start, n.end), find = src(e.object), key2 = e.computed ? src(e.property) : JSON.stringify(e.property.name);
  if (when) try {
    parseExpression(when);
  } catch (x) {
    throw new Error(`Cannot read ${when}: ${x.message}`);
  }
  let r = await open(ctx.browser, { url: ctx.url, route: ctx.route, view: ctx.view, config: { blind: !0, checks: !1 }, patience: ctx.patience });
  try {
    let start = `(() => { const { object } = __sentinel; const find = () => { const camera = __sentinel.camera, scene = __sentinel.scene; return (${find}) }; __sentinel.who(find, ${key2}, ${when ? `v => (${when})` : "null"}) })()`;
    for (let i = 0; i < 200 && !await r.tab.run("!!globalThis.__sentinel").catch(() => !1); i++) await new Promise((d) => setTimeout(d, 50));
    await r.tab.run(start), await r.ready(), await r.play();
    let t = (await r.facts()).trap;
    t.hit && (t.hit.at = await ctx.sources.mine(t.hit.stack, 6));
    for (let w of t.writers.slice(0, 8)) w.at = await ctx.sources.mine(w.stack, 3);
    return t;
  } finally {
    await r.close();
  }
}

// src/scan.mjs
import { posix } from "node:path";

// src/files.mjs
import { execFileSync as execFileSync2 } from "node:child_process";
import { existsSync as existsSync2, readdirSync, readFileSync as readFileSync2, statSync } from "node:fs";
import { extname as extname2, join as join3, relative, sep as sep2 } from "node:path";
var SKIP = /(^|\/)(node_modules|bower_components|dist|build|out|coverage|vendor|\.git|\.next|\.svelte-kit|\.nuxt|\.cache|\.vite)(\/|$)|\.min\.(js|mjs|css)$|(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/, git = (dir, ...a) => {
  try {
    return execFileSync2("git", ["-C", dir, ...a], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], maxBuffer: 64e6 });
  } catch {
    return null;
  }
};
function files(root) {
  let listed = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard"), all;
  if (listed !== null) all = [...new Set(listed.split("\0").filter(Boolean))];
  else {
    all = [];
    let walk2 = (d) => {
      for (let e of readdirSync(d, { withFileTypes: !0 })) {
        let p = join3(d, e.name), r = relative(root, p).split(sep2).join("/");
        if (!SKIP.test(r + (e.isDirectory() ? "/" : "")))
          if (e.isDirectory()) {
            let own = "";
            try {
              own = readFileSync2(join3(p, ".gitignore"), "utf8").trim();
            } catch {
            }
            own !== "*" && walk2(p);
          } else e.isFile() && all.push(r);
      }
    };
    walk2(root);
  }
  return all.filter((f) => !SKIP.test(f) && existsSync2(join3(root, f))).sort();
}
var tracked = (root) => {
  let l = git(root, "ls-files", "-z");
  return l === null ? null : new Set(l.split("\0").filter(Boolean));
}, ignored = (root, f) => {
  try {
    return execFileSync2("git", ["-C", root, "check-ignore", "-q", f], { stdio: "ignore" }), !0;
  } catch {
    return !1;
  }
}, read = (root, f, limit = 2e6) => {
  try {
    let p = join3(root, f);
    return statSync(p).size > limit ? "" : readFileSync2(p, "utf8");
  } catch {
    return "";
  }
}, kind = (f) => extname2(f).slice(1).toLowerCase();

// src/secrets.mjs
var RULES = [
  ["AWS access key", /\b(AKIA|ASIA)[0-9A-Z]{16}\b/],
  ["private key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA |PGP )?PRIVATE KEY/],
  ["GitHub token", /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})\b/],
  ["Stripe secret key", /\b[sr]k_live_[A-Za-z0-9]{20,}\b/],
  ["Anthropic key", /\bsk-ant-[A-Za-z0-9_-]{30,}/],
  ["OpenAI key", /\bsk-(?:proj-|svcacct-)?[A-Za-z0-9_-]{32,}/],
  ["Slack token", /\bxox[abprs]-[A-Za-z0-9-]{20,}/],
  ["Discord webhook", /discord(?:app)?\.com\/api\/webhooks\/\d{15,}\/[\w-]{40,}/],
  ["Discord bot token", /\b[MNO][A-Za-z\d_-]{23,27}\.[A-Za-z\d_-]{6}\.[A-Za-z\d_-]{27,}\b/],
  ["Telegram bot token", /\b\d{8,10}:AA[A-Za-z0-9_-]{33}\b/],
  ["SendGrid key", /\bSG\.[\w-]{22}\.[\w-]{43}\b/],
  ["Mapbox secret token", /\bsk\.eyJ[\w-]{20,}\.[\w-]{20,}/],
  ["Supabase secret key", /\bsb_secret_[\w-]{20,}/],
  ["npm token", /\bnpm_[A-Za-z0-9]{36}\b/],
  ["Hugging Face token", /\bhf_[A-Za-z0-9]{34}\b/],
  ["ElevenLabs key", /\bsk_[a-f0-9]{48}\b/],
  ["database address with a password", /\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|redis|rediss|amqp):\/\/[^\s:@/'"`]+:(?!\/\/)([^\s@'"`]{3,})@(?!localhost|127\.0\.0\.1|db[:/]|postgres[:/])[\w.-]+/]
], NAMED = /\b([A-Za-z0-9_]*(?:secret|password|passwd|private_?key|api_?key|access_?token|auth_?token|service_?role)[A-Za-z0-9_]*)['"]?\s*[:=]\s*['"`]([^'"`\s]{12,})['"`]/ig, FAKE = /example|placeholder|your[-_ ]?|xxxx|changeme|dummy|sample|<|\$\{|process\.env|import\.meta|not-a-real|test[-_]?(key|secret)|12345678|localhost/i, spread = (s) => {
  let n = {};
  for (let c of s) n[c] = (n[c] ?? 0) + 1;
  return Object.values(n).reduce((h, k) => h - k / s.length * Math.log2(k / s.length), 0);
};
function secrets(text) {
  let out = [], line = (i) => text.slice(0, i).split(`
`).length;
  for (let [kind2, re] of RULES) for (let m of text.matchAll(new RegExp(re, "g")))
    FAKE.test(m[0]) && kind2 !== "private key" || out.push({ kind: kind2, line: line(m.index), sure: !0 });
  for (let m of text.matchAll(/\beyJ[\w-]{10,}\.(eyJ[\w-]{10,})\.[\w-]{10,}/g)) try {
    JSON.parse(Buffer.from(m[1], "base64url").toString()).role === "service_role" && out.push({ kind: "Supabase service key, which skips every rule of the database", line: line(m.index), sure: !0 });
  } catch {
  }
  for (let m of text.matchAll(NAMED)) {
    let l = line(m.index);
    !/public|publishable|anon/i.test(m[1]) && !FAKE.test(m[2]) && spread(m[2]) > 3 && !/^[a-z]+([-_.][a-z]+)*$/i.test(m[2]) && !out.some((o) => o.line === l) && out.push({ kind: `value called ${m[1]}`, line: l, sure: !1 });
  }
  return out.filter((o, i) => out.findIndex((p) => p.kind === o.kind && p.line === o.line) === i);
}

// src/scan.mjs
var CODE = /* @__PURE__ */ new Set(["js", "mjs", "cjs", "jsx", "ts", "mts", "cts", "tsx", "vue", "svelte", "html"]), NET = /^(node:)?(http|https|http2|net)$|^(ws|express|fastify|koa|hono|socket\.io|uWebSockets\.js|colyseus|geckos\.io|@geckos\.io\/server|bun|@hono\/.*|@fastify\/.*|@colyseus\/(core|ws-transport|tools|playground)|cors)$/, QUIET = /* @__PURE__ */ new Set(["connection", "connect", "connect_error", "disconnect", "disconnecting", "error", "close", "open", "end", "upgrade", "listening", "data", "finish", "exit", "ready", "reconnect", "request", "headers", "ping", "pong", "drain", "SIGINT", "SIGTERM", "uncaughtException", "unhandledRejection"]), WORTH = /^(coins?|gold|money|cash|gems?|credits?|balance|score|points|xp|exp|level|lvl|hp|health|lives|damage|dmg|price|cost|amount|reward|ammo|kills|wins|rank|admin|isAdmin|role|speed)$/i;
function units(f, text) {
  return kind(f) !== "vue" && kind(f) !== "svelte" && kind(f) !== "html" ? [{ text, line: 0 }] : [...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)].filter((m) => m[2].trim() && !/type=["']?(application\/(ld\+)?json|importmap|x-)/i.test(m[1])).map((m) => ({ text: m[2], line: text.slice(0, m.index + m[0].indexOf(">") + 1).split(`
`).length - 1 }));
}
var ast = (text, f) => {
  let typed = /^(ts|mts|cts|tsx|vue|svelte)$/.test(kind(f));
  try {
    return parse(text, { sourceType: "unambiguous", errorRecovery: !0, allowReturnOutsideFunction: !0, allowAwaitOutsideFunction: !0, plugins: [...typed ? ["typescript"] : [], ...kind(f) === "ts" || kind(f) === "mts" ? [] : ["jsx"], "decorators"] });
  } catch {
    return null;
  }
}, isNode = (n) => n && typeof n.type == "string", isFn = (n) => /^(FunctionDeclaration|FunctionExpression|ArrowFunctionExpression|ObjectMethod|ClassMethod|ClassPrivateMethod)$/.test(n?.type);
function kids(n) {
  let out = [];
  for (let k in n) {
    if (k === "loc" || k === "leadingComments" || k === "trailingComments" || k === "innerComments" || k === "extra") continue;
    let v = n[k];
    if (Array.isArray(v))
      for (let x of v) isNode(x) && out.push(x);
    else isNode(v) && out.push(v);
  }
  return out;
}
function walk(n, f, up = []) {
  if (f(n, up) !== !1) {
    up.push(n);
    for (let k of kids(n)) walk(k, f, up);
    up.pop();
  }
}
var name = (n) => n?.type === "Identifier" ? n.name : n?.type === "MemberExpression" || n?.type === "OptionalMemberExpression" ? n.computed ? "" : n.property.name ?? "" : n?.type === "StringLiteral" ? n.value : "", str = (n) => n?.type === "StringLiteral" ? n.value : n?.type === "TemplateLiteral" && !n.expressions.length ? n.quasis[0].value.cooked : null, member = (n) => n?.type === "MemberExpression" || n?.type === "OptionalMemberExpression", call = (n) => n?.type === "CallExpression" || n?.type === "OptionalCallExpression";
function readProject(root) {
  let list = files(root), mods = [];
  for (let f of list) {
    if (!CODE.has(kind(f)) || /\.d\.ts$/.test(f)) continue;
    let text = read(root, f, 1e6);
    if (!(!text || text.length / text.split(`
`).length > 400) && !(/(^|\n)\/\/[#@]\s*sourceMappingURL=/.test(text) || /[^\n]{5000,}/.test(text)))
      for (let u of units(f, text)) {
        let tree = ast(u.text, f);
        tree && mods.push({ file: f, text: u.text, shift: u.line, tree, imports: [] });
      }
  }
  for (let m of mods) walk(m.tree.program, (n) => {
    let s = n.type === "ImportDeclaration" || n.type === "ExportNamedDeclaration" || n.type === "ExportAllDeclaration" ? n.source?.value : call(n) && (n.callee.name === "require" || n.callee.type === "Import") ? str(n.arguments[0]) : n.type === "ImportExpression" ? str(n.source) : null;
    s && m.imports.push(s), member(n) && /^(Bun|Deno)$/.test(n.object.name) && name(n) === "serve" && (m.server = !0);
  });
  let near = (from, to) => {
    let p = posix.normalize(posix.join(posix.dirname(from), to)).replace(/\.(m|c)?jsx?$/, "");
    return mods.filter((m) => {
      let f = m.file.replace(/\.\w+$/, "");
      return f === p || f === p + "/index";
    });
  }, queue = mods.filter((m) => m.server ||= m.imports.some((i) => NET.test(i)));
  for (let m; m = queue.pop(); ) for (let i of m.imports) if (i.startsWith(".")) for (let t of near(m.file, i)) t.server || (t.server = !0, queue.push(t));
  return { root, list, mods };
}
function flow2(project, found) {
  let fns = /* @__PURE__ */ new Map();
  for (let m of project.mods) walk(m.tree.program, (n, up) => {
    let id = n.id?.name ?? (isFn(n) ? name(n.key) || name(up.at(-1)?.id) || (up.at(-1)?.type === "ObjectProperty" || up.at(-1)?.type === "ClassProperty" ? name(up.at(-1).key) : "") : "");
    isFn(n) && id && fns.set(id, [...fns.get(id) ?? [], { n, m }]);
  });
  let done = /* @__PURE__ */ new Set();
  function run(fn, m, tags, env2, depth = 0) {
    let mark = `${m.file}:${m.shift}:${fn.start}:${JSON.stringify([...tags])}`;
    if (done.has(mark) || depth > 5) return;
    done.add(mark);
    let src = (n) => m.text.slice(n.start, n.end), line = (n) => n.loc.start.line + m.shift, checked = /* @__PURE__ */ new Set(), schema = /\.(safeParse|parse|validate|validateSync|assert)\(/.test(src(fn).replace(/JSON\.parse\(/g, ""));
    walk(fn, (n) => {
      if (n.type === "BinaryExpression" && /^([<>]=?|===?|!==?)$/.test(n.operator)) for (let [a, b] of [[n.left, n.right], [n.right, n.left]])
        a.type === "UnaryExpression" && a.operator === "typeof" || n.operator.length > 1 && /=$/.test(n.operator) && !/^[<>]/.test(n.operator) && b.type === "NullLiteral" || checked.add(src(a));
      if (call(n) && /^(isFinite|isInteger|isSafeInteger|min|max|clamp\w*|valid\w*|is[A-Z]\w*|check\w*|sanitize\w*|escape\w*|number|has|hasOwn|includes|test|encodeURIComponent|normalize|basename)$/.test(name(n.callee))) for (let a of n.arguments) checked.add(src(a));
    });
    let tag = (n) => {
      if (!n) return null;
      switch (n.type) {
        case "Identifier":
          return tags.get(n.name) ?? null;
        case "TSAsExpression":
        case "TSNonNullExpression":
        case "TSTypeAssertion":
        case "AwaitExpression":
        case "ParenthesizedExpression":
          return tag(n.expression ?? n.argument);
        case "MemberExpression":
        case "OptionalMemberExpression": {
          let t = tag(n.object);
          return t === "req" ? /^(body|query|params|headers|cookies)$/.test(name(n)) ? "body" : null : t === "who" ? null : n.computed && (tag(n.property) === "raw" || tag(n.property) === "body") && !t ? "who" : t === "event" ? name(n) === "data" ? "raw" : null : t ? t === "num" ? null : "raw" : null;
        }
        case "TemplateLiteral":
          return n.expressions.some((e) => /raw|body/.test(tag(e))) ? "raw" : null;
        case "BinaryExpression": {
          let a = tag(n.left), b = tag(n.right);
          return n.operator === "+" ? a === "raw" || b === "raw" || a === "body" || b === "body" ? "raw" : a ?? b : a || b ? "num" : null;
        }
        case "LogicalExpression":
          return tag(n.left) ?? tag(n.right);
        case "ConditionalExpression":
          return tag(n.consequent) ?? tag(n.alternate);
        case "UnaryExpression":
          return n.operator === "+" && tag(n.argument) ? "num" : null;
        case "ObjectExpression":
          return n.properties.some((p) => p.type === "SpreadElement" && /body/.test(tag(p.argument))) ? "body" : null;
        case "CallExpression":
        case "OptionalCallExpression": {
          let f = name(n.callee), a = n.arguments[0];
          if (member(n.callee) && n.callee.object.name === "JSON" && f === "parse") return tag(a) ? "body" : null;
          if (/^(Number|parseInt|parseFloat|BigInt)$/.test(f)) return tag(a) ? "num" : null;
          if (/^(String|decode|structuredClone|unpack|decodeURIComponent)$/.test(f)) return tag(a) ? f === "decode" || f === "unpack" ? "body" : "raw" : null;
          if (member(n.callee) && /^(toString|trim|slice|substring|substr|toLowerCase|toUpperCase|split|join|replace|concat|text|json)$/.test(f)) {
            let t = tag(n.callee.object);
            return t === "req" ? "body" : t === "raw" || t === "body" ? (/^(slice|substring|substr)$/.test(f), "raw") : null;
          }
          return member(n.callee) && f === "get" && /^(raw|body)$/.test(tag(a)) && !tag(n.callee.object) ? "who" : null;
        }
      }
      return null;
    }, bind = (p, t) => {
      if (!(!p || !t)) {
        if (p.type === "Identifier") tags.set(p.name, t);
        else if (p.type === "AssignmentPattern") bind(p.left, t);
        else if (p.type === "ObjectPattern") for (let q of p.properties) bind(q.value ?? q.argument, t === "req" ? /^(body|query|params)$/.test(name(q.key)) ? "body" : null : t === "event" ? name(q.key) === "data" ? "raw" : null : q.type === "RestElement" ? t : "raw");
        else if (p.type === "ArrayPattern") for (let q of p.elements) bind(q, "raw");
      }
    }, say = (rule, n, title, more = {}) => found.push({ rule, at: `${m.file}:${line(n)}`, code: m.text.split(`
`)[n.loc.start.line - 1].trim().slice(0, 160), title, message: env2.name ?? "", ...more }), ok = (n) => schema || checked.has(src(n));
    walk(fn, (n, up) => {
      if (n !== fn && isFn(n) && listen(n, up, m)) return !1;
      if (n.type === "SwitchCase" && str(n.test) && (env2 = { ...env2, name: str(n.test) }), n.type === "VariableDeclarator" && bind(n.id, tag(n.init)), n.type === "ForOfStatement") {
        let t = tag(n.right);
        bind(n.left.declarations?.[0]?.id, t === "req" || t ? "raw" : null);
      }
      if (n.type === "AssignmentExpression") {
        let t = tag(n.right), l = n.left;
        if (l.type === "Identifier") {
          t && tags.set(l.name, t);
          return;
        }
        if (!member(l)) return;
        let holder = tag(l.object), field = name(l);
        if (/^(innerHTML|outerHTML|srcdoc)$/.test(field)) {
          t === "raw" && !ok(n.right) && say("html", n, "Text from other players becomes part of the page as HTML");
          return;
        }
        if (env2.side !== "server") return;
        if (l.computed && /raw|body/.test(tag(l.property)) && member(l.object) && l.object.computed && /raw|body/.test(tag(l.object.property)) && say("proto", n, 'A player names both keys that are written, "__proto__" included'), (holder === "who" || l.object.type === "Identifier" && tags.get(l.object.name) === "who") && say("identity", n, "The message says whose record is changed", { field }), t === "body" && !ok(n.right)) return say("mass", n, "The whole message is stored as it came");
        (t === "raw" || t === "num") && !ok(n.right) && holder !== "raw" && say("trust", n, "", { field: field || src(l) });
      }
      if (n.type === "JSXAttribute" && n.name.name === "dangerouslySetInnerHTML" && kids(n).some((k) => {
        let hit = !1;
        return walk(k, (x) => {
          tag(x) === "raw" && (hit = !0);
        }), hit;
      }) && say("html", n, "Text from other players becomes part of the page as HTML"), n.type === "NewExpression" && n.callee.name === "Function" && n.arguments.some(tag) && say("code", n, "Text from the network is run as code"), call(n)) {
        let f = name(n.callee), a = n.arguments, t0 = tag(a[0]), own = member(n.callee) ? name(n.callee.object) : "";
        n.callee.type === "Identifier" && f === "eval" && t0 && say("code", n, "Text from the network is run as code"), /^(insertAdjacentHTML|write|writeln|html)$/.test(f) && a.some((x) => tag(x) === "raw") && (f !== "write" && f !== "writeln" || own === "document") && (f !== "html" || env2.side !== "server") && say("html", n, "Text from other players becomes part of the page as HTML"), env2.side === "server" && (own === "Object" && f === "assign" && a[0]?.type !== "ObjectExpression" && a.slice(1).some((x) => tag(x) === "body") && !schema && say("mass", n, "The whole message is copied into the record, with every field a player adds"), /^(merge|defaultsDeep|extend|deepMerge)$/.test(f) && a.slice(1).some((x) => tag(x) === "body") && say("proto", n, 'A message is merged into an object, "__proto__" included'), /^(exec|execSync|spawn|spawnSync)$/.test(f) && a.some(tag) && !/^(re|regex|pattern)/i.test(own) && n.callee.object?.type !== "RegExpLiteral" && say("code", n, "Text from the network becomes a command of the computer"), /^(query|execute|raw|prepare|exec|all|run|unsafe|\$queryRawUnsafe|\$executeRawUnsafe)$/.test(f) && a[0] && (a[0].type === "TemplateLiteral" || a[0].type === "BinaryExpression") && t0 === "raw" && /\b(select|insert|update|delete|where|from|set)\b/i.test(src(a[0])) && say("sql", n, "Text from the network becomes part of a database command"), /^(readFile|readFileSync|createReadStream|sendFile|writeFile|writeFileSync|unlink)$/.test(f) && (t0 === "raw" || a[0] && kids(a[0]).some((k) => tag(k) === "raw")) && !kids(a[0]).concat(a[0]).some(ok) && say("path", n, "A player names the file that is opened"), member(n.callee) && n.callee.computed && /raw|body/.test(tag(n.callee.property)) && !ok(n.callee.property) && say("dispatch", n, 'A player names the function that is called, "constructor" included'), own === "JSON" && f === "parse" && env2.crash && t0 && !up.some((u) => u.type === "TryStatement" && u.block.start <= n.start && u.block.end >= n.end) && say("parse", n, 'A message that is no JSON throws here, and nobody catches it. In a "message" listener that ends the server'));
        let known = fns.get(f);
        if (known?.length === 1 && a.some(tag)) {
          let t = /* @__PURE__ */ new Map(), k = known[0];
          k.n.params.forEach((p, i) => {
            let v = tag(a[i]);
            if (v) {
              let keep = [tags];
              bindInto(t, p, v), keep.length = 0;
            }
          }), t.size && run(k.n, k.m, t, { ...env2, crash: env2.crash && !up.some((u) => u.type === "TryStatement") }, depth + 1);
        }
      }
    });
  }
  let bindInto = (map, p, t) => {
    if (p.type === "Identifier") map.set(p.name, t);
    else if (p.type === "AssignmentPattern") bindInto(map, p.left, t);
    else if (p.type === "ObjectPattern") for (let q of p.properties) q.value && bindInto(map, q.value, "raw");
  };
  function listen(fn, up, m) {
    let host = up.at(-1), side = m.server ? "server" : "client", t = /* @__PURE__ */ new Map(), set = (i, v) => {
      fn.params[i] && bindInto2(t, fn.params[i], v);
    }, env2 = { side };
    if (call(host) && host.arguments.includes(fn)) {
      let f = name(host.callee), first = str(host.arguments[0]);
      if (/^(on|once|addListener|addEventListener|onMessage)$/.test(f) && first !== null || f === "onMessage")
        if (f === "onMessage")
          set(side === "server" ? 1 : 0, "body"), env2.name = first ?? "";
        else if (f === "addEventListener") {
          if (first !== "message") return !1;
          set(0, "event");
        } else if (first === "message" && !m.imports.some((i) => /^socket\.io/.test(i)))
          set(0, "raw"), env2.crash = side === "server";
        else {
          if (QUIET.has(first)) return !1;
          if (m.imports.some((i) => /socket\.io|geckos/.test(i)) || /^(socket|io|client|channel|conn|ws|room)$/i.test(name(host.callee.object)))
            fn.params.forEach((_, i) => set(i, "body")), env2.name = first;
          else return !1;
        }
      else if (side === "server" && /^(get|post|put|patch|delete|all)$/.test(f) && first?.startsWith("/"))
        set(0, "req"), env2.name = first;
      else return !1;
    } else if (host?.type === "AssignmentExpression" && name(host.left) === "onmessage") set(0, "event");
    else if (side === "server" && fn.type === "ObjectMethod" && name(fn.key) === "message" && fn.params.length > 1)
      set(1, "raw");
    else return !1;
    return t.size && run(fn, m, t, env2), t.size > 0;
  }
  let bindInto2 = (map, p, t) => {
    if (p.type === "ObjectPattern")
      for (let q of p.properties) q.value && bindInto2(map, q.value, t === "event" ? name(q.key) === "data" ? "raw" : null : t === "req" ? /^(body|query|params)$/.test(name(q.key)) ? "body" : null : "raw");
    else t && bindInto(map, p, t);
  };
  for (let m of project.mods) walk(m.tree.program, (n, up) => {
    isFn(n) && listen(n, up, m);
  });
}
function settings(project, found) {
  let { root, list, mods } = project;
  for (let m of mods) {
    let say = (rule, n, title) => found.push({ rule, at: `${m.file}:${n.loc.start.line + m.shift}`, code: m.text.split(`
`)[n.loc.start.line - 1].trim().slice(0, 160), title }), props = (o) => o?.type === "ObjectExpression" ? Object.fromEntries(o.properties.filter((p) => p.key).map((p) => [name(p.key), p.value ?? p])) : {};
    walk(m.tree.program, (n, up) => {
      if (n.type === "NewExpression" && /^(WebSocketServer|Server)$/.test(name(n.callee)) && m.imports.includes("ws")) {
        let o = props(n.arguments[0]);
        n.arguments[0]?.type === "ObjectExpression" && !o.maxPayload && !n.arguments[0].properties.some((p) => p.type === "SpreadElement") && say("payload", n, "A single message may be 100 MB. Set maxPayload, a few kB are enough for a game");
      }
      if (call(n) && name(n.callee) === "static" && m.server && n.arguments[0]) {
        let a = str(n.arguments[0]) ?? (/^(__dirname|import\.meta\.dirname|process\.cwd\(\))$/.test(m.text.slice(n.arguments[0].start, n.arguments[0].end)) ? "." : null);
        a !== null && /^\.?\/?$/.test(a) && say("static", n, "The whole project folder is served, with the code of the server and .env");
      }
      if (n.type === "ObjectProperty" && name(n.key) === "rejectUnauthorized" && n.value.value === !1 && say("tls", n, "Certificates are not checked, so anyone on the way can read and change the connection"), call(n) && name(n.callee) === "random" && name(n.callee.object) === "Math") {
        let to = [...up].reverse().find((u) => u.type === "VariableDeclarator" || u.type === "AssignmentExpression" || u.type === "ObjectProperty"), w = name(to?.id ?? to?.left ?? to?.key);
        /token|session|secret|password|auth|apikey/i.test(w) && say("random", n, `${w} comes from Math.random(), which can be guessed. Use crypto.randomUUID()`);
      }
      call(n) && /^(sign|verify)$/.test(name(n.callee)) && m.imports.includes("jsonwebtoken") && str(n.arguments[1]) && say("secret", n, "The key that signs players in is written in the code"), member(n) && /^(VITE|NEXT_PUBLIC|REACT_APP|PUBLIC)_\w*(SECRET|PRIVATE|SERVICE_ROLE|PASSWORD|ADMIN_KEY)/.test(name(n)) && say("secret", n, `${name(n)} is built into the game, so every player can read it`);
    });
  }
  let kept = tracked(root);
  for (let f of list) {
    let k = kind(f), text = CODE.has(k) || /^(json|ya?ml|toml|txt|md|cfg|ini|sh|rules|sql)$/.test(k) || /(^|\/)\.env/.test(f) ? read(root, f, 3e6) : "";
    if (/(^|\/)\.env(\.(?!example|sample|template)[\w.]+)?$/.test(f) && kept?.has(f) ? found.push({ rule: "secret", at: f, title: "This file is in git, so everyone with the repository has its passwords" }) : /(^|\/)\.env$/.test(f) && kept && !ignored(root, f) && found.push({ rule: "secret", at: f, title: "git does not ignore this file yet. The next commit of everything publishes it" }), !/(^|\/)(test|tests|__tests__|fixtures|examples?)\//.test(f)) {
      if (text && !/(^|\/)\.env/.test(f)) for (let s of secrets(text)) found.push({ rule: "secret", at: `${f}:${s.line}`, title: `${s.kind[0].toUpperCase() + s.kind.slice(1)} in the code${s.sure ? "" : ", as it seems"}`, soft: !s.sure });
      if (/(^|\/)\.env/.test(f)) for (let l of text.split(`
`).entries()) /^(VITE|NEXT_PUBLIC|REACT_APP|PUBLIC)_/.test(l[1].trim()) && secrets(l[1]).some((s) => s.sure) && found.push({ rule: "secret", at: `${f}:${l[0] + 1}`, title: `${l[1].split("=")[0].trim()} is built into the game, so every player can read this key` });
      if (/\.rules$/.test(f)) for (let [i, l] of text.split(`
`).entries()) (/allow\s+[^:;]*(write|create|update|delete)[^:;]*(:\s*if\s+true\b|;)/.test(l) || /allow\s+[^:]*write[^:]*:\s*if\s+request\.time/.test(l)) && found.push({ rule: "rules", at: `${f}:${i + 1}`, code: l.trim(), title: "Everybody may write here, without being signed in" });
      if (/database\.rules\.json$/.test(f)) for (let [i, l] of text.split(`
`).entries()) /"\.write"\s*:\s*("true"|true)/.test(l) && found.push({ rule: "rules", at: `${f}:${i + 1}`, code: l.trim(), title: "Everybody may write here, without being signed in" });
    }
  }
  let sql = list.filter((f) => /supabase\/migrations\/.*\.sql$/.test(f)).map((f) => [f, read(root, f)]), whole = sql.map((s) => s[1]).join(`
`).toLowerCase().replace(/"/g, "");
  for (let [f, text] of sql) for (let m of text.matchAll(/create\s+table\s+(?:if\s+not\s+exists\s+)?((?:"?public"?\.)?"?(\w+)"?)\s*\(/gi)) !/^\w+\.\w/.test(m[1].replace(/^"?public"?\./, "")) && !new RegExp(`alter\\s+table\\s+(only\\s+)?(if\\s+exists\\s+)?(public\\.)?${m[2].toLowerCase()}\\s+(force\\s+|enable\\s+)row\\s+level\\s+security`).test(whole) && found.push({ rule: "rules", at: `${f}:${text.slice(0, m.index).split(`
`).length}`, title: `Table ${m[2]} has no row level security, so every player can read and change it with the public key` });
}
var RANK = { code: 0, sql: 0, secret: 0, rules: 0, static: 0, html: 0, parse: 0, mass: 0, identity: 1, proto: 1, path: 1, dispatch: 1, trust: 1, tls: 1, random: 1, payload: 2 };
function scan(root) {
  let project = readProject(root), raw = [];
  flow2(project, raw), settings(project, raw);
  let out = [];
  for (let f of raw)
    if (!out.some((o) => o.at === f.at && o.rule === f.rule)) {
      if (f.rule === "trust" || f.rule === "identity") {
        let old = out.find((o) => o.rule === f.rule && o.message === f.message && o.at.split(":")[0] === f.at.split(":")[0]);
        if (old) {
          old.fields.includes(f.field) || old.fields.push(f.field);
          continue;
        }
        f.fields = [f.field];
      }
      out.push(f);
    }
  for (let f of out)
    if (f.rule === "trust") {
      let w = f.fields.filter((x) => WORTH.test(x));
      f.rank = w.length ? 0 : 1, f.title = w.length ? `The player decides about ${w.join(", ")}${f.message ? ` in "${f.message}"` : ""}` : `${f.fields.slice(0, 6).join(", ")} ${f.fields.length > 1 ? "are" : "is"} taken from the player without a check${f.message ? ` in "${f.message}"` : ""}`;
    } else
      f.rank = f.soft ? 1 : RANK[f.rule], f.message && (f.title += ` ("${f.message}")`);
  return { found: out.sort((a, b) => a.rank - b.rank || (a.at < b.at ? -1 : 1)), files: project.mods.length, server: [...new Set(project.mods.filter((m) => m.server).map((m) => m.file))], project };
}

// src/codec.mjs
var utf = new TextDecoder(), enc = new TextEncoder();
function unpack(bytes, at = 0) {
  let view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), i = at, text = (n) => {
    if (i + n > bytes.length) throw new Error("short");
    let s = utf.decode(bytes.subarray(i, i + n));
    return i += n, s;
  }, bin = (n) => {
    if (i + n > bytes.length) throw new Error("short");
    let b = bytes.slice(i, i + n);
    return i += n, { $bin: Buffer.from(b).toString("base64") };
  }, list = (n) => Array.from({ length: n }, read2), map = (n) => {
    let o = {};
    for (let k = 0; k < n; k++) {
      let key2 = read2();
      Object.defineProperty(o, String(key2), { value: read2(), enumerable: !0, configurable: !0, writable: !0 });
    }
    return o;
  }, num = (f, n) => {
    let v = view[f](i);
    return i += n, typeof v == "bigint" ? Number(v) : v;
  };
  function read2() {
    if (i >= bytes.length) throw new Error("short");
    let b = bytes[i++];
    if (b < 128) return b;
    if (b < 144) return map(b & 15);
    if (b < 160) return list(b & 15);
    if (b < 192) return text(b & 31);
    if (b >= 224) return b - 256;
    switch (b) {
      case 192:
        return null;
      case 194:
        return !1;
      case 195:
        return !0;
      case 196:
        return bin(num("getUint8", 1));
      case 197:
        return bin(num("getUint16", 2));
      case 198:
        return bin(num("getUint32", 4));
      case 202:
        return num("getFloat32", 4);
      case 203:
        return num("getFloat64", 8);
      case 204:
        return num("getUint8", 1);
      case 205:
        return num("getUint16", 2);
      case 206:
        return num("getUint32", 4);
      case 207:
        return num("getBigUint64", 8);
      case 208:
        return num("getInt8", 1);
      case 209:
        return num("getInt16", 2);
      case 210:
        return num("getInt32", 4);
      case 211:
        return num("getBigInt64", 8);
      case 217:
        return text(num("getUint8", 1));
      case 218:
        return text(num("getUint16", 2));
      case 219:
        return text(num("getUint32", 4));
      case 220:
        return list(num("getUint16", 2));
      case 221:
        return list(num("getUint32", 4));
      case 222:
        return map(num("getUint16", 2));
      case 223:
        return map(num("getUint32", 4));
    }
    throw new Error("not MessagePack");
  }
  return { value: read2(), end: i };
}
function pack(v) {
  let out = [], u16 = (n) => out.push(n >> 8 & 255, n & 255), u32 = (n) => out.push(n >>> 24, n >>> 16 & 255, n >>> 8 & 255, n & 255), put = (v2) => {
    if (v2 == null) out.push(192);
    else if (v2 === !0) out.push(195);
    else if (v2 === !1) out.push(194);
    else if (typeof v2 == "number")
      if (Number.isInteger(v2) && v2 >= 0 && v2 < 128) out.push(v2);
      else if (Number.isInteger(v2) && v2 < 0 && v2 >= -32) out.push(v2 + 256);
      else if (Number.isInteger(v2) && v2 >= 0 && v2 < 4294967296)
        out.push(206), u32(v2);
      else {
        out.push(203);
        let d = new DataView(new ArrayBuffer(8));
        d.setFloat64(0, v2), out.push(...new Uint8Array(d.buffer));
      }
    else if (typeof v2 == "string") {
      let b = enc.encode(v2);
      b.length < 32 ? out.push(160 | b.length) : (out.push(219), u32(b.length));
      for (let x of b) out.push(x);
    } else if (Array.isArray(v2))
      out.push(220), u16(v2.length), v2.forEach(put);
    else if (typeof v2.$bin == "string") {
      let b = Buffer.from(v2.$bin, "base64");
      out.push(198), u32(b.length);
      for (let x of b) out.push(x);
    } else {
      let e = Object.entries(v2);
      out.push(222), u16(e.length);
      for (let [k, x] of e)
        put(k), put(x);
    }
  };
  return put(v), Uint8Array.from(out);
}
var b64 = (b) => ({ b64: Buffer.from(b).toString("base64") }), NAMES2 = ["type", "t", "event", "e", "op", "action", "cmd", "command", "kind", "msg", "message", "method", "a"], nameKey = (m) => NAMES2.find((k) => typeof m[k] == "string" && m[k].length < 40 && !/\s/.test(m[k]));
function parse2(data) {
  if (typeof data == "string") {
    let io = data.match(/^(4?2(?:\/[^,]*,)?)(\d*)(\[[\s\S]*)$/);
    if (io) try {
      let a = JSON.parse(io[3]);
      if (typeof a[0] == "string") return { lang: "socket.io", name: a[0], body: a.length === 2 ? a[1] : a.slice(1), write: (b, name2 = a[0]) => io[1] + JSON.stringify([name2, ...a.length === 2 ? [b] : [].concat(b)]), raw: (t) => io[1] + t };
    } catch {
    }
    if (/^(0\{|[1-6]$|2probe|3probe|40|41)/.test(data)) return { lang: "socket.io", control: !0 };
    let m;
    try {
      m = JSON.parse(data);
    } catch {
      return null;
    }
    if (Array.isArray(m) && typeof m[0] == "string") return { lang: "JSON", name: m[0], body: m.length === 2 ? m[1] : m.slice(1), write: (b, name2 = m[0]) => JSON.stringify([name2, ...m.length === 2 ? [b] : [].concat(b)]), raw: (t) => t };
    if (m && typeof m == "object" && !Array.isArray(m)) {
      let k = nameKey(m);
      return { lang: "JSON", key: k, name: k ? m[k] : `{${Object.keys(m).slice(0, 5).join(", ")}}`, body: m, write: (b, name2) => JSON.stringify(name2 === void 0 || !k ? b : { ...b, [k]: name2 }), raw: (t) => t };
    }
    return { lang: "JSON", name: Array.isArray(m) ? "[list]" : typeof m, body: m, write: (b) => JSON.stringify(b), raw: (t) => t };
  }
  let bytes = Uint8Array.from(Buffer.from(data.b64, "base64"));
  if (!bytes.length) return null;
  if (bytes[0] === 13) try {
    let n = unpack(bytes, 1);
    if (typeof n.value == "string" || typeof n.value == "number") {
      let has = n.end < bytes.length, v = has ? unpack(bytes, n.end) : { value: void 0, end: n.end };
      if (v.end === bytes.length) return { lang: "Colyseus", name: String(n.value), body: v.value, write: (b, name2 = n.value) => b64([13, ...pack(name2), ...b === void 0 ? [] : pack(b)]), raw: null };
    }
  } catch {
  }
  try {
    let v = unpack(bytes);
    if (v.end === bytes.length && v.value && typeof v.value == "object") {
      let m = v.value, list = Array.isArray(m) && typeof m[0] == "string", k = !Array.isArray(m) && nameKey(m);
      return { lang: "MessagePack", key: k || void 0, name: list ? m[0] : k ? m[k] : Array.isArray(m) ? "[list]" : `{${Object.keys(m).slice(0, 5).join(", ")}}`, body: list ? m.length === 2 ? m[1] : m.slice(1) : m, write: (b, name2) => b64(pack(list ? [name2 ?? m[0], ...m.length === 2 ? [b] : [].concat(b)] : name2 === void 0 || !k ? b : { ...b, [k]: name2 })), raw: null };
    }
  } catch {
  }
  return null;
}
function leaves(v, path = [], out = [], depth = 0) {
  if (v !== null && typeof v == "object" && depth < 8)
    for (let [k, x] of Object.entries(v)) {
      if (out.length > 5e3) break;
      leaves(x, [...path, k], out, depth + 1);
    }
  else out.push([path, v]);
  return out;
}
var change = (v, path, to) => {
  if (!path.length) return to;
  let c = Array.isArray(v) ? [...v] : { ...v };
  return to === GONE && path.length === 1 ? (delete c[path[0]], c) : (Object.defineProperty(c, path[0], { value: change(v?.[path[0]], path.slice(1), to), enumerable: !0, writable: !0, configurable: !0 }), c);
}, GONE = /* @__PURE__ */ Symbol("gone");

// src/probe.mjs
var Line = class {
  constructor(url) {
    this.url = url, this.heard = [], this.closed = !1;
  }
  open() {
    return new Promise((ok, no) => {
      let ws = this.ws = new WebSocket(this.url);
      ws.binaryType = "arraybuffer";
      let t = setTimeout(() => {
        try {
          ws.close();
        } catch {
        }
        no(new Error("the server did not answer the connection"));
      }, 9e3);
      ws.onopen = () => {
        clearTimeout(t), ok();
      }, ws.onerror = () => {
        clearTimeout(t), no(new Error("connection failed"));
      }, ws.onclose = () => {
        this.closed = !0;
      }, ws.onmessage = (e) => {
        let data = typeof e.data == "string" ? e.data : { b64: Buffer.from(e.data).toString("base64") };
        this.heard.push({ data, p: parse2(data) });
      };
    });
  }
  say(raw) {
    this.ws.send(typeof raw == "string" ? raw : Buffer.from(raw.b64, "base64"));
  }
  warm(ms) {
    return new Promise((r) => setTimeout(r, ms));
  }
  has(from, mark) {
    return this.heard.slice(from).some((h) => {
      let b = h.p?.body ?? h.data;
      return typeof b == "object" ? JSON.stringify(b).includes(mark) : String(b).includes(mark);
    });
  }
  get dead() {
    return this.closed || !this.ws || this.ws.readyState > 1;
  }
  close() {
    try {
      this.ws?.close();
    } catch {
    }
  }
};
async function probe({ url, talk, say }) {
  let hits = [], isControl = (l) => {
    let p = parse2(l);
    return !p || p.control || p.lang === "socket.io" && !p.name;
  }, hello = talk.filter(isControl), moves = talk.filter((l) => !isControl(l));
  if (!moves.length) return { hits, spoke: 0 };
  let watcher = new Line(url), actor = new Line(url), reopen = async () => {
    watcher = new Line(url), await watcher.open();
    for (let h of hello) try {
      watcher.say(h);
    } catch {
    }
    await watcher.warm(300);
  };
  try {
    await watcher.open(), await actor.open();
    for (let h of hello)
      try {
        watcher.say(h), actor.say(h);
      } catch {
      }
    await actor.warm(700);
    let seen = /* @__PURE__ */ new Set(), tag = 0;
    for (let raw of moves) {
      let p = parse2(raw);
      if (!(!p || p.control || !p.body || typeof p.body != "object"))
        for (let [path, value] of leaves(p.body)) {
          if (p.key && path.length === 1 && path[0] === p.key || typeof value != "number" || !Number.isFinite(value)) continue;
          let spot = `${p.name}|${path.join(".")}`;
          if (seen.has(spot)) continue;
          seen.add(spot);
          let mark = value >= 0 ? 7e6 + ++tag : -(7e6 + ++tag), at = watcher.heard.length;
          if (actor.dead) break;
          try {
            actor.say(p.write(change(p.body, path, mark), p.name));
          } catch {
            continue;
          }
          if (await actor.warm(350), actor.dead) {
            hits.push({ name: p.name, field: path.join("."), crash: !0 });
            break;
          }
          watcher.has(at, String(mark)) && hits.push({ name: p.name, field: path.join("."), relay: !0 });
        }
    }
  } finally {
    watcher?.close(), actor?.close();
  }
  return { hits, spoke: moves.length };
}

// src/dig.mjs
async function dig(ctx, scan2, say) {
  let r = await open(ctx.browser, { url: ctx.online ?? ctx.url, route: ctx.route, view: ctx.view, config: { blind: !0 } }), talk = [], sockets = [];
  try {
    await r.ready(), await r.play();
    let news = await r.tab.run("__sentinel.news()");
    sockets = news.map((s) => s.url), talk = news.flatMap((s) => s.log.filter(([dir]) => dir === "out").map(([, , data]) => data));
  } finally {
    await r.close();
  }
  if (!sockets.length) return { played: !1 };
  let url = sockets[0], origin = new URL(ctx.online ?? ctx.url).origin;
  say(`Playing a second player against ${new URL(url).host} ...`);
  let { hits, spoke } = await probe({ url, origin, talk, say });
  return { played: !0, url, spoke, hits };
}

// src/report.mjs
var HEAD = { broken: "BROKEN", wrong: "WRONG", note: "NOTES" }, lines = (p, i) => [`${i}. ${p.title}  [${p.id}]`, ...p.detail.map((d) => `   ${d}`), ...p.at?.length ? [`   ${p.wrote ? "Written" : "At"}: ${p.at[0].at}${p.at[0].fn ? ` in ${p.at[0].fn}` : ""}${p.at[0].code ? `   ${p.at[0].code}` : ""}`, ...p.at.slice(1).map((a) => `       called from ${a.at}${a.fn ? ` in ${a.fn}` : ""}`)] : []];
function playReport(r, game) {
  let out = [], f = r.facts;
  out.push(`${game.target}: ${f.version ? `three.js r${f.version}, ${f.objects} objects` : f.webgl ? "WebGL without three.js" : "no WebGL"}. Route: ${game.route.seconds} s, ${game.route.steps.length} steps. Tried: ${r.tried.join(", ")}.`), game.routeFile ? game.savedRoute && out.push("Route read from .sentinel/route.json.") : out.push("No route was given, so sentinel saw only what happens without a player. Write .sentinel/route.json and play again."), f.iframe && out.push(`The game sits in a frame. Play ${f.iframe} directly.`);
  let n = 0;
  for (let level of ["broken", "wrong", "note"]) {
    let list = r.found.filter((p) => p.level === level);
    if (list.length) {
      out.push("", HEAD[level]);
      for (let p of list.slice(0, level === "note" ? 10 : 30)) out.push(...lines(p, ++n));
      level === "note" && list.length > 10 && out.push(`   ... and ${list.length - 10} more in .sentinel/play.json`);
    }
  }
  return r.found.some((p) => p.level !== "note") || out.push("", "Nothing broke on this route."), out.push("", "Picture at the end of the route: .sentinel/view.png"), out.join(`
`);
}
function whoReport(t, text, when) {
  let place = (a) => a?.length ? a.map((x, i) => `${i ? "    called from " : "  "}${x.at}${x.fn ? ` in ${x.fn}` : ""}${!i && x.code ? `   ${x.code}` : ""}`).join(`
`) : "  (no line of code known)";
  return t.seen ? when ? t.hit ? `${text} fulfils "${when}" for the first time in frame ${t.hit.frame}: ${t.hit.before} -> ${t.hit.value}
${t.hit.born ? "  It has this value from the start. Watch the place that creates the object." : place(t.hit.at)}` : `${text} never fulfils "${when}" on this route. It went from ${t.first} to ${t.last}.${t.reason ? ` ${t.reason}.` : ""}` : t.writers.length ? `${text} went from ${t.first} to ${t.last}. Written by:
` + t.writers.slice(0, 8).map((w) => `- ${w.times} times, ${w.from} -> ${w.last}, first in frame ${w.frame}
${place(w.at)}`).join(`
`) : `Nobody writes ${text} on this route. It stays ${t.last}.${t.reason ? ` ${t.reason}.` : ""}` : `${text} could not be watched: ${t.reason || "the object never existed on this route"}.`;
}

// src/secure-report.mjs
var WHY = {
  trust: "A player can send any value. The server must decide the numbers that matter, never the browser.",
  identity: "The message carries the id of the record to change, so a player can name somebody else.",
  mass: "Store only the fields you expect, by name. A player can add isAdmin, role or coins.",
  proto: 'Setting "__proto__" this way can change every object at once. Use a Map, or block that key.',
  dispatch: 'A player names the function, so "constructor" or any other can be reached. Use a fixed table of allowed names.',
  path: "Build the path yourself from an id. A player can ask for ../../.env or /etc/passwd.",
  sql: "Use parameters ($1, ?) instead of putting the text into the command.",
  code: "Never run text from the network. Decide from a fixed list of actions instead.",
  html: "Use textContent, not innerHTML, so a message cannot bring its own script or buttons.",
  parse: "Wrap the JSON.parse in try/catch. One broken message must not end the whole server.",
  payload: "Set maxPayload on the WebSocket server. A few kilobytes are plenty for a game.",
  static: "Serve only the folder with the built game, never the project root.",
  secret: "Keep secrets on the server and out of git. Give the browser only public keys.",
  rules: "Require a signed-in user and check the owner before a write.",
  tls: "Never turn certificate checking off. Trust the system certificates.",
  random: "Math.random() is guessable. Use crypto.randomUUID() or crypto.getRandomValues()."
}, liveLine = (h) => h.crash ? `Confirmed live: a changed "${h.field}" in "${h.name}" dropped the connection. A bad message from any player can take the server down.` : `Confirmed live: a second player set "${h.field}" of "${h.name}" to a number of its own and the server sent it on to the other player.`;
function secureReport(r, game) {
  let out = [`${game.target}: ${r.scan.files} files read, ${r.scan.server.length ? `server code in ${r.scan.server.slice(0, 4).join(", ")}${r.scan.server.length > 4 ? ` and ${r.scan.server.length - 4} more` : ""}` : "no server code found (a game with no server of its own)"}.`];
  r.liveError ? out.push(`The live play could not run: ${r.liveError}`) : r.live && out.push(r.live.played ? `Played a second player against ${new URL(r.live.url).host}: ${r.live.spoke} kinds of message tried.` : "No live play: the game opened no connection on this route. Give a route that goes online with --online to confirm the server findings.");
  let hits = r.live?.hits ?? [], used = /* @__PURE__ */ new Set(), noteFor = (f) => {
    let h = hits.find((h2, i) => !used.has(i) && h2.name && f.message && h2.name === f.message);
    if (h)
      return used.add(hits.indexOf(h)), liveLine(h);
  }, groups = [["HOLES", 0], ["WORTH CLOSING", 1], ["SMALLER THINGS", 2]];
  for (let [head, rank] of groups) {
    let list = r.scan.found.filter((f) => f.rank === rank);
    if (!list.length) continue;
    out.push("", head);
    let n = 0;
    for (let f of list) {
      out.push(`${++n}. ${f.title}`), f.at && out.push(`   ${f.at}${f.code ? `   ${f.code}` : ""}`), WHY[f.rule] && out.push(`   ${WHY[f.rule]}`);
      let note = noteFor(f);
      note && out.push(`   ${note}`);
    }
  }
  let extra = hits.filter((_, i) => !used.has(i));
  if (extra.length) {
    out.push("", "FOUND ONLY LIVE");
    let n = 0;
    for (let h of extra) out.push(`${++n}. ${liveLine(h).replace("Confirmed live: ", "")}`);
  }
  return !r.scan.found.length && !hits.length ? out.push("", r.live?.played ? "No holes found in the code, and the server passed every trick the live play threw at it." : "No holes found in the code that was read.") : out.push("", "A finding is a place to look. Fix the server, never the browser: every player can change the browser."), out.join(`
`);
}

// src/source.mjs
import { SourceMap } from "node:module";
import { readFileSync as readFileSync3 } from "node:fs";
import { fileURLToPath } from "node:url";
var LIB = /node_modules|\/\.vite\/deps\/|three(\.\w+)*\.(m|c)?js|three\/(src|build|examples)|^sentinel:|^node:/, FRAME = /^\s*(?:at\s+)?(?:(.*?)\s*[(@])?((?:https?|file|sentinel|node|webpack|blob):[^\s)]*?|\/[^\s):]+|[A-Za-z]:\\[^):]+):(\d+)(?::(\d+))?\)?\s*$/, Sources = class {
  constructor(root = process.cwd()) {
    this.root = root, this.scripts = /* @__PURE__ */ new Map(), this.list = null;
  }
  async script(url) {
    if (this.scripts.has(url)) return this.scripts.get(url);
    let job = (async () => {
      let text = "", map = null;
      try {
        text = /^https?:/.test(url) ? await (await fetch(url, { signal: AbortSignal.timeout(1e4) })).text() : readFileSync3(url.startsWith("file:") ? fileURLToPath(url) : url, "utf8");
      } catch {
        return { text, map };
      }
      let at = [...text.matchAll(/[#@]\s*sourceMappingURL=(\S+)/g)].at(-1)?.[1];
      try {
        if (at?.startsWith("data:")) {
          let [head, body] = at.split(/,(.*)/s);
          map = JSON.parse(/base64/.test(head) ? Buffer.from(body, "base64").toString() : decodeURIComponent(body));
        } else at && /^https?:/.test(url) && (map = await (await fetch(new URL(at, url), { signal: AbortSignal.timeout(1e4) })).json());
      } catch {
      }
      return { text, map: map ? new SourceMap(map) : null, raw: map, base: at && !at.startsWith("data:") && /^https?:/.test(url) ? new URL(at, url).href : url };
    })();
    return this.scripts.set(url, job), job;
  }
  // The file of the project that this path means: the one with the longest matching end.
  local(path) {
    this.list ??= files(this.root);
    let clean = decodeURIComponent(path.replace(/[?#].*$/, "")).replace(/^[a-z-]+:\/\/[^/]*/, "").replace(/^\/@fs/, ""), parts = clean.split("/").filter((p) => p && p !== ".." && p !== ".");
    for (let i = 0; i < parts.length; i++) {
      let end = parts.slice(i).join("/"), hit = this.list.filter((f) => f === end || f.endsWith("/" + end));
      if (hit.length) return hit.sort((a, b) => a.length - b.length)[0];
    }
    return parts.join("/");
  }
  async place(url, line, column = 1) {
    let s = await this.script(url), e = s.map?.findEntry(line - 1, column - 1);
    if (e?.originalSource !== void 0) {
      let i = s.raw.sources?.findIndex((x) => x === e.originalSource || (s.raw.sourceRoot ?? "") + x === e.originalSource), text = s.raw.sourcesContent?.[i];
      return { path: e.originalSource, file: this.local(new URL(e.originalSource, s.base).href), line: e.originalLine + 1, code: text?.split(`
`)[e.originalLine]?.trim().slice(0, 160) ?? "", name: e.name };
    }
    return { path: url, file: /^https?:/.test(url) ? this.local(new URL(url).pathname === "/" ? "/index.html" : url) : this.local(url), line, column, code: (s.text.split(`
`)[line - 1] ?? "").slice(0, 1e3).length > 300 ? "" : (s.text.split(`
`)[line - 1] ?? "").trim().slice(0, 160) };
  }
  async stack(text) {
    let out = [];
    for (let l of String(text ?? "").split(`
`)) {
      let m = l.match(FRAME);
      if (!m || m[2].startsWith("sentinel:") || m[2].startsWith("node:")) continue;
      let p = await this.place(m[2], +m[3], +(m[4] ?? 1)), fn = (m[1] ?? "").replace(/^(async|new|Object\.|Module\.)\s*/, "").trim();
      if (out.push({ ...p, fn: p.code && !p.column && fn.length < 3 ? "" : fn, lib: LIB.test(p.path) || LIB.test(m[2]) && !/^https?:\/\/[^/]+\/(src|main|game)/.test(m[2]) }), out.length >= 14) break;
    }
    return out;
  }
  // The game's own lines, nearest first.
  async mine(text, most = 4) {
    let all = await this.stack(text), own = all.filter((f) => !f.lib);
    return (own.length ? own : all).slice(0, most).map((f) => ({ at: `${f.file}:${f.line}`, fn: f.fn, code: f.code }));
  }
};

// src/store.mjs
import { access, mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname as dirname2, join as join5 } from "node:path";
var HOME = ".sentinel";
var save = async (f, data) => {
  let to = join5(HOME, f);
  return await mkdir(dirname2(to), { recursive: !0 }), await writeFile(join5(HOME, ".gitignore"), `*
`, { flag: "wx" }).catch((e) => {
    if (e.code !== "EEXIST") throw e;
  }), await writeFile(to, typeof data == "string" || Buffer.isBuffer(data) ? data : JSON.stringify(data, null, 1)), to;
};

// src/main.mjs
var HELP = `sentinel: finds bugs and security holes in a browser game, and proves them by playing

  play   <address or folder>        play the game as a rough player and report what breaks
  secure <address or folder>        read the code for holes, then play a cheater to confirm them
  who    <address or folder> <value> [when]   which line of code sets a value (e.g. game.player.hp)

A folder is served on this computer. An http address is used as given (for a dev server).

  --route <file.json>   what the player does; without it only the start of the game is seen
  --online <address>    the multiplayer version, if it needs its own address or ?online
  --only  a,b           for play: only these trials ()`;
async function withGame(target, o, work) {
  let saved = join6(".sentinel", "route.json"), routeFile = o.route ? resolve(o.route) : existsSync3(saved) ? resolve(saved) : null, route = readRoute(routeFile), local = !/^https?:/.test(target), site = local ? await serve(resolve(target)) : null;
  return session(
    site,
    () => launch({ software: !0 }),
    async (browser) => {
      let url = site?.url ?? target, base = url.replace(/\/$/, ""), online = o.online ? /^https?:/.test(o.online) ? o.online : o.online.startsWith("?") ? base + o.online : base + "/" + o.online.replace(/^\//, "") : null, ctx = {
        browser,
        url,
        online,
        route,
        routeFile,
        view: { width: 960, height: 540 },
        sources: new Sources(local ? resolve(target) : process.cwd()),
        patience: 6e4
      };
      return await work(ctx);
    }
  );
}
async function main(argv, say = console.log) {
  let {
    values: o,
    positionals: [cmd, target, ...rest]
  } = parseArgs({
    args: argv,
    allowPositionals: !0,
    options: {
      route: { type: "string" },
      online: { type: "string" },
      only: { type: "string" },
      json: { type: "boolean" },
      help: { type: "boolean" }
    }
  });
  if (o.help || !["play", "secure", "who"].includes(cmd) || !target)
    return say(HELP), o.help ? 0 : 1;
  if (cmd === "play")
    return withGame(target, o, async (ctx) => {
      let r2 = await play(ctx, o.json ? console.error : say, o.only?.split(","));
      return await save("view.png", Buffer.from(r2.png ?? "", "base64")), await save("play.json", r2), say(
        `
` + (o.json ? JSON.stringify(r2.found, null, 1) : playReport(r2, {
          target,
          route: ctx.route,
          routeFile: ctx.routeFile,
          savedRoute: !o.route && !!ctx.routeFile
        }))
      ), 0;
    });
  if (cmd === "who")
    return withGame(target, o, async (ctx) => {
      let t = await who(ctx, rest[0], rest[1]);
      return say(whoReport(t, rest[0], rest[1])), 0;
    });
  let root = /^https?:/.test(target) ? process.cwd() : resolve(target), code2 = scan(root), needsLive = code2.server.length > 0 || code2.found.some((f) => f.message), r = { scan: code2 };
  return needsLive ? await withGame(target, o, async (ctx) => {
    say("Reading the code ..."), r.live = await dig(ctx, code2, say);
  }).catch((e) => {
    r.liveError = e.message;
  }) : say("Reading the code ..."), await save("secure.json", { ...r, scan: { found: code2.found, files: code2.files, server: code2.server } }), say(`
` + secureReport(r, { target })), 0;
}

// src/cli.mjs
main(process.argv.slice(2)).then((c) => {
  process.exitCode = c;
}, (e) => {
  console.error(process.env.SENTINEL_DEBUG ? e : e.message), process.exitCode = 1;
});
