import{e as v}from"./index-CmGDNC0_.js";import{r as f}from"./vendor-react-D5MCN-mB.js";(function(){try{var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:typeof self<"u"?self:{};e.SENTRY_RELEASE={id:"0.6.23"};var t=new e.Error().stack;t&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[t]="d796980c-098b-433d-88d8-b76b6bb7e5f9",e._sentryDebugIdIdentifier="sentry-dbid-d796980c-098b-433d-88d8-b76b6bb7e5f9")}catch{}})();/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var x=v("outline","chevron-left","IconChevronLeft",[["path",{d:"M15 6l-6 6l6 6",key:"svg-0"}]]);/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var M=v("outline","loader-2","IconLoader2",[["path",{d:"M12 3a9 9 0 1 0 9 9",key:"svg-0"}]]);/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var D=v("outline","message","IconMessage",[["path",{d:"M8 9h8",key:"svg-0"}],["path",{d:"M8 13h6",key:"svg-1"}],["path",{d:"M18 4a3 3 0 0 1 3 3v8a3 3 0 0 1 -3 3h-5l-5 3v-3h-2a3 3 0 0 1 -3 -3v-8a3 3 0 0 1 3 -3h12z",key:"svg-2"}]]);const y="wafflebase:chat-draft:",b=30*24*60*60*1e3,p=50,c=(e,t)=>`${y}${e}:${t}`,m=e=>`${y}${e}`;function h(e){if(!e)return null;try{const t=JSON.parse(e);if(typeof t.text=="string"&&typeof t.at=="number")return{text:t.text,at:t.at}}catch{}return null}function d(e,t){try{const o=h(window.localStorage.getItem(c(e,t)));return o?Date.now()-o.at>b?"":o.text:window.sessionStorage.getItem(c(e,t))??""}catch{return""}}function S(e){const t=`${y}${e}:`,o=Date.now(),a=[],r=window.localStorage;for(let s=0;s<r.length;s++){const n=r.key(s);if(!(n!=null&&n.startsWith(t)))continue;const l=h(r.getItem(n));!l||o-l.at>b?a.push({key:n,at:-1}):a.push({key:n,at:l.at})}a.sort((s,n)=>n.at-s.at);for(const[s,n]of a.entries())(n.at<0||s>=p)&&r.removeItem(n.key)}const i=new Set,u=()=>{for(const e of i)e()},g={get(e,t){return e===void 0?"":d(e,t)},has(e,t){return e!==void 0&&d(e,t).trim()!==""},subscribe(e){return i.size===0&&window.addEventListener("storage",u),i.add(e),()=>{i.delete(e),i.size===0&&window.removeEventListener("storage",u)}},dropLegacy(e){try{window.sessionStorage.removeItem(m(e)),window.localStorage.removeItem(m(e))}catch{}},set(e,t,o){if(e===void 0)return;const a=d(e,t);try{if(window.sessionStorage.removeItem(c(e,t)),o){const r={text:o,at:Date.now()};window.localStorage.setItem(c(e,t),JSON.stringify(r)),a||S(e)}else window.localStorage.removeItem(c(e,t))}catch{}!a.trim()!=!o.trim()&&u()},clear(e,t){g.set(e,t,"")}},w=f.createContext(null),C={open:()=>{},close:()=>{},isOpen:!1};function _(e,t,o){const a=g.get(e,t);g.set(e,t,a.trim()?`${a}
${o}`:o)}function $(){var e;return((e=f.useContext(w))==null?void 0:e.api)??C}function I(){var e;return((e=f.useContext(w))==null?void 0:e.available)??!1}function L(){return f.useContext(w)}export{w as C,x as I,$ as a,L as b,D as c,M as d,g as e,_ as s,I as u};
