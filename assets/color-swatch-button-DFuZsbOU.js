import{d,g as p}from"./index-BbvC1gjg.js";import{p as t}from"./vendor-app-Db34GHcj.js";import{j as n,r as u}from"./vendor-react-BEmA41or.js";import{t as h}from"./toolbar.messages-DOYc3JGY.js";(function(){try{var e=typeof window<"u"?window:typeof global<"u"?global:typeof globalThis<"u"?globalThis:typeof self<"u"?self:{};e.SENTRY_RELEASE={id:"0.6.28"};var r=new e.Error().stack;r&&(e._sentryDebugIds=e._sentryDebugIds||{},e._sentryDebugIds[r]="4c758601-d959-402a-8c8b-1c540164bc61",e._sentryDebugIdIdentifier="sentry-dbid-4c758601-d959-402a-8c8b-1c540164bc61")}catch{}})();/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var m=d("outline","align-center","IconAlignCenter",[["path",{d:"M4 6l16 0",key:"svg-0"}],["path",{d:"M8 12l8 0",key:"svg-1"}],["path",{d:"M6 18l12 0",key:"svg-2"}]]);/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var E=d("outline","align-left","IconAlignLeft",[["path",{d:"M4 6l16 0",key:"svg-0"}],["path",{d:"M4 12l10 0",key:"svg-1"}],["path",{d:"M4 18l14 0",key:"svg-2"}]]);/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var D=d("outline","align-right","IconAlignRight",[["path",{d:"M4 6l16 0",key:"svg-0"}],["path",{d:"M10 12l10 0",key:"svg-1"}],["path",{d:"M6 18l14 0",key:"svg-2"}]]);/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var k=d("outline","typography","IconTypography",[["path",{d:"M4 20l3 0",key:"svg-0"}],["path",{d:"M14 20l7 0",key:"svg-1"}],["path",{d:"M6.9 15l6.9 0",key:"svg-2"}],["path",{d:"M10.2 6.3l5.8 13.7",key:"svg-3"}],["path",{d:"M5 20l6 -16l2 0l7 16",key:"svg-4"}]]);/**
 * @license @tabler/icons-react v3.31.0 - MIT
 *
 * This source code is licensed under the MIT license.
 * See the LICENSE file in the root directory of this source tree.
 */var x=d("outline","underline","IconUnderline",[["path",{d:"M7 5v5a5 5 0 0 0 10 0v-5",key:"svg-0"}],["path",{d:"M5 19h14",key:"svg-1"}]]);const A=["#000000",t.neutrals.light.ink,"#4A3826",t.neutrals.light.sub,"#857060","#A89784","#CFC3B0","#FFFFFF",t.syrupDeep,t.syrup,t.syrupBright,t.butter,t.berry,t.berryBright,t.leaf,t.leafBright,"#1A73E8","#039BE5","#00897B","#00BCD4","#3F51B5","#673AB7","#7B1FA2","#D81B60","#4E342E","#795548","#5D4037","#607D8B","#455A64","#FF5722","#FFC107","#4CAF50"],w=["#FFFFFF",t.neutrals.light.paper,t.neutrals.light.bg,"#F4ECDB",t.neutrals.light.rule,"#D7C5A0","#BFA67C","#A89784","#FBE8A8","#F4E4D2","#FAD7B0","#F8DADC","#F4C2C5","#E0EAD0","#C7DAA9","#F0E6CC","#D9E8FB","#BBD9F5","#CFE8E5","#B0DAD0","#DCDFF4","#C1C6E8","#E6D7EC","#F8D7E2","#F5F5F5","#E8E8E8","#D5D5D5","#BBBBBB","#FFE0B2","#FFECB3","#C8E6C9","#B2DFDB"];function b({selected:e=!1,className:r}){return n.jsx("span",{"data-testid":"none-swatch","aria-hidden":"true",className:`relative inline-block h-5 w-5 shrink-0 overflow-hidden rounded-sm border bg-white ${e?"border-foreground ring-2 ring-ring/50":"border-border"} ${r??""}`,children:n.jsx("svg",{viewBox:"0 0 20 20",className:"absolute inset-0 h-full w-full",preserveAspectRatio:"none",children:n.jsx("line",{x1:"2",y1:"18",x2:"18",y2:"2",stroke:"#EA4335",strokeWidth:"1.5"})})})}function y({color:e,label:r,onClick:s,selected:a,title:o}){return n.jsx("button",{type:"button","aria-label":r,"aria-pressed":a,title:o??r,onClick:s,className:p("h-5 w-5 cursor-pointer rounded-sm border transition-transform hover:scale-125",a?"border-foreground ring-2 ring-ring/50":"border-border"),style:{backgroundColor:e}})}function j({colors:e,onSelect:r,onReset:s,noneLabel:a,colorKind:o}){const l=h().colorGrid,c=a??l.reset,g=o??l.color;return n.jsxs(n.Fragment,{children:[n.jsxs("button",{type:"button","data-none-control":!0,"aria-label":c,className:"mb-2 flex w-full cursor-pointer items-center gap-2 rounded px-2 py-1 text-xs hover:bg-muted",onClick:s,children:[n.jsx(b,{}),c]}),n.jsx("div",{className:"grid grid-cols-8 gap-1",children:e.map(i=>n.jsx(y,{color:i,label:l.select(g,i),title:i,onClick:()=>r(i)},i))})]})}const F=u.forwardRef(({icon:e,color:r,label:s,className:a,disabled:o,...l},c)=>n.jsxs("button",{ref:c,type:"button","aria-label":s,disabled:o,className:["inline-flex h-7 w-7 cursor-pointer flex-col items-center justify-center rounded-md text-sm hover:bg-muted disabled:pointer-events-none disabled:opacity-50",a??""].filter(Boolean).join(" "),...l,children:[n.jsx("span",{className:"flex h-3.5 items-center justify-center",children:e}),n.jsx("span",{className:"mt-0.5 block h-[3px] w-4 rounded-sm border",style:{backgroundColor:r??"transparent",borderColor:r||"var(--border)"}})]}));F.displayName="ColorSwatchButton";export{w as B,F as C,k as I,b as N,A as T,j as a,x as b,m as c,D as d,E as e,y as f};
